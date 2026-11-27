import jsPDF from 'jspdf'
import html2canvas from 'html2canvas'
import { v4 as uuid } from 'uuid'
import { supabase } from '../lib/supabaseClient'
import type { MCQOption, QuestionPart, TrueFalseOption } from '../types'
import { PART_TITLES, groupByPart } from './examParts'

/**
 * FILE PDF ĐỀ THI (chỉ đề bài — KHÔNG kèm đáp án, lời giải)
 *  - generateExamPdf: dựng đề từ câu hỏi (đề tạo từ Word / Kho câu hỏi), công thức vẽ bằng
 *    MathJax như trên web rồi chụp từng trang A4 -> PDF. Mỗi câu là 1 khối, không bị cắt đôi.
 *  - uploadExamPdf: tải PDF (file gốc của GV hoặc file vừa tạo) lên bucket 'exam-files' và
 *    ghi link vào exams.source_pdf_url. Học sinh chỉ nhận link qua RPC get_exam_pdf_url sau khi nộp bài.
 */

export const EXAM_PDF_BUCKET = 'exam-files'

export interface PdfQuestion {
  part: QuestionPart
  content_html: string
  options: MCQOption[] | TrueFalseOption[] | null
  points: number
}

const PAGE_W = 794 // A4 ở 96dpi
const PAGE_H = 1123
const PAD = 48
const CONTENT_H = PAGE_H - PAD * 2

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)
}

/** Đảm bảo không lọt đáp án: bỏ thẻ <u> (gạch chân đáp án đúng còn sót từ Word). */
function stripAnswerMarks(html: string): string {
  return (html || '').replace(/<\/?u>/gi, '')
}

function questionBlock(q: PdfQuestion, label: string): string {
  let body = `<div><b>${esc(label)}.</b> ${stripAnswerMarks(q.content_html)}</div>`
  if (q.part === 'mcq') {
    const opts = ((q.options as MCQOption[]) || []).filter((o) => (o.html || '').trim() !== '')
    body +=
      '<div style="display:flex;flex-wrap:wrap;column-gap:24px;margin-top:4px">' +
      opts
        .map(
          (o) =>
            `<div style="flex:1 1 ${opts.some((x) => (x.html || '').length > 60) ? '100%' : '45%'};min-width:45%"><b>${esc(
              o.key,
            )}.</b> ${stripAnswerMarks(o.html)}</div>`,
        )
        .join('') +
      '</div>'
  } else if (q.part === 'true_false') {
    body += ((q.options as TrueFalseOption[]) || [])
      .map((o) => `<div style="margin-left:12px"><b>${esc(o.key)})</b> ${stripAnswerMarks(o.html)}</div>`)
      .join('')
  }
  return `<div data-pdf-block style="margin-bottom:12px;break-inside:avoid">${body}</div>`
}

function buildExamHtml(title: string, questions: PdfQuestion[], subtitle?: string): string {
  const head =
    `<div data-pdf-block style="text-align:center;margin-bottom:14px">` +
    `<div style="font-size:19px;font-weight:700">${esc(title)}</div>` +
    (subtitle ? `<div style="font-size:14px;font-style:italic">${esc(subtitle)}</div>` : '') +
    `</div>`
  // Theo mẫu đề của Bộ: nhóm theo PHẦN I, II, III (IV), đánh số lại từ Câu 1 ở mỗi phần.
  const parts = groupByPart(questions)
    .map(
      (g) =>
        `<div data-pdf-block style="font-weight:700;margin:10px 0 6px">${esc(PART_TITLES[g.part])}</div>` +
        g.items.map(({ q, no }) => questionBlock(q, `Câu ${no}`)).join(''),
    )
    .join('')
  return head + parts + `<div data-pdf-block style="text-align:center;margin-top:16px">— HẾT —</div>`
}

async function typeset(el: HTMLElement) {
  const mj = window.MathJax
  for (let i = 0; i < 50 && !mj?.typesetPromise; i++) await new Promise((r) => setTimeout(r, 100))
  if (window.MathJax?.typesetPromise) await window.MathJax.typesetPromise([el])
}

/** Dựng PDF đề thi (không đáp án) từ danh sách câu hỏi. */
export async function generateExamPdf(
  title: string,
  questions: PdfQuestion[],
  opts: { subtitle?: string; onProgress?: (msg: string) => void } = {},
): Promise<Blob> {
  const src = document.createElement('div')
  src.setAttribute('data-pdf-source', '')
  src.style.cssText =
    `position:absolute;left:-10000px;top:0;width:${PAGE_W - PAD * 2}px;background:#fff;color:#111;` +
    `font-family:"Times New Roman",Times,serif;font-size:16px;line-height:1.6;`
  src.innerHTML = buildExamHtml(title, questions, opts.subtitle)
  document.body.appendChild(src)
  let pageDiv: HTMLDivElement | null = null
  try {
    opts.onProgress?.('Đang dựng công thức...')
    await typeset(src)
    await (document as any).fonts?.ready
    await Promise.all(
      Array.from(src.querySelectorAll('img')).map((im) => (im.decode ? im.decode().catch(() => undefined) : undefined)),
    )
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))

    // Chia trang theo từng khối (mỗi câu 1 khối); khối dài hơn 1 trang thì cắt lát.
    type Item = { el: HTMLElement; shift: number; height: number }
    const pages: Item[][] = []
    let cur: Item[] = []
    let y = 0
    for (const el of Array.from(src.querySelectorAll<HTMLElement>('[data-pdf-block]'))) {
      const cs = getComputedStyle(el)
      const h = Math.ceil(el.getBoundingClientRect().height + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom))
      if (h <= 0) continue
      if (h <= CONTENT_H) {
        if (y + h > CONTENT_H && y > 0) {
          pages.push(cur)
          cur = []
          y = 0
        }
        cur.push({ el, shift: 0, height: h })
        y += h
      } else {
        if (y > 0) pages.push(cur)
        cur = []
        y = 0
        for (let shift = 0; shift < h; shift += CONTENT_H) {
          pages.push([{ el, shift, height: Math.min(CONTENT_H, h - shift) }])
        }
      }
    }
    if (cur.length) pages.push(cur)

    const pdf = new jsPDF({ unit: 'mm', format: 'a4' })
    const wMm = pdf.internal.pageSize.getWidth()
    const hMm = pdf.internal.pageSize.getHeight()
    for (let i = 0; i < pages.length; i++) {
      opts.onProgress?.(`Đang tạo trang ${i + 1}/${pages.length}...`)
      await new Promise((r) => setTimeout(r, 0))
      if (i > 0) pdf.addPage()
      pageDiv = document.createElement('div')
      pageDiv.style.cssText =
        `position:absolute;left:-9999px;top:0;width:${PAGE_W}px;height:${PAGE_H}px;box-sizing:border-box;` +
        `padding:${PAD}px;overflow:hidden;background:#fff;color:#111;` +
        `font-family:"Times New Roman",Times,serif;font-size:16px;line-height:1.6;`
      for (const it of pages[i]) {
        const wrap = document.createElement('div')
        wrap.style.cssText = `height:${it.height}px;overflow:hidden;`
        const clone = it.el.cloneNode(true) as HTMLElement
        clone.removeAttribute('data-pdf-block')
        clone.style.marginTop = `-${it.shift}px`
        wrap.appendChild(clone)
        pageDiv.appendChild(wrap)
      }
      const foot = document.createElement('div')
      foot.style.cssText = `position:absolute;bottom:16px;left:0;right:0;text-align:center;font-size:12px;color:#555`
      foot.textContent = `Trang ${i + 1}/${pages.length}`
      pageDiv.appendChild(foot)
      document.body.appendChild(pageDiv)
      const canvas = await html2canvas(pageDiv, {
        scale: 2,
        useCORS: true,
        backgroundColor: '#ffffff',
        ignoreElements: (el) => el.hasAttribute('data-pdf-source'),
        onclone: (doc) => {
          const st = doc.createElement('style')
          st.textContent = 'mjx-container, mjx-container * { overflow: visible !important; max-width: none !important; }'
          doc.head.appendChild(st)
        },
      })
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.9), 'JPEG', 0, 0, wMm, hMm)
      document.body.removeChild(pageDiv)
      pageDiv = null
    }
    return pdf.output('blob')
  } finally {
    if (pageDiv?.parentNode) pageDiv.parentNode.removeChild(pageDiv)
    if (src.parentNode) src.parentNode.removeChild(src)
  }
}

/**
 * Tải PDF lên Storage và ghi vào bảng exams. Đường dẫn: <teacher_id>/<exam_id>/<mã ngẫu nhiên>.pdf
 * (mã ngẫu nhiên -> không đoán được link khi chưa được cấp). Xoá file cũ nếu có.
 */
export async function uploadExamPdf(
  examId: string,
  teacherId: string,
  file: Blob,
  generated: boolean,
  oldPath?: string | null,
): Promise<{ url: string; path: string }> {
  if (file.size > 50 * 1024 * 1024) throw new Error('File PDF quá 50 MB.')
  const path = `${teacherId}/${examId}/${uuid()}.pdf`
  const { error: upErr } = await supabase.storage
    .from(EXAM_PDF_BUCKET)
    .upload(path, file, { contentType: 'application/pdf', upsert: false })
  if (upErr) throw new Error('Không tải được file PDF lên: ' + upErr.message)
  const { data } = supabase.storage.from(EXAM_PDF_BUCKET).getPublicUrl(path)
  const url = data.publicUrl
  const { error: dbErr } = await supabase
    .from('exams')
    .update({ source_pdf_url: url, source_pdf_path: path, source_pdf_generated: generated })
    .eq('id', examId)
  if (dbErr) throw new Error('Không lưu được link PDF: ' + dbErr.message)
  if (oldPath && oldPath !== path) await supabase.storage.from(EXAM_PDF_BUCKET).remove([oldPath])
  return { url, path }
}

export async function removeExamPdf(examId: string, path?: string | null) {
  if (path) await supabase.storage.from(EXAM_PDF_BUCKET).remove([path])
  const { error } = await supabase
    .from('exams')
    .update({ source_pdf_url: null, source_pdf_path: null, source_pdf_generated: false })
    .eq('id', examId)
  if (error) throw new Error(error.message)
}

/** Học sinh: tải PDF về máy (tên file theo tên đề). */
export async function downloadPdfFromUrl(url: string, fileName: string) {
  try {
    const res = await fetch(url)
    if (!res.ok) throw new Error(String(res.status))
    const blob = await res.blob()
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${fileName.replace(/[\\/:*?"<>|]/g, '').trim() || 'de-thi'}.pdf`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  } catch {
    window.open(url, '_blank', 'noopener')
  }
}
