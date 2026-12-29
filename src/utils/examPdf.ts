import jsPDF from 'jspdf'
import html2canvas from 'html2canvas'
import { v4 as uuid } from 'uuid'
import { supabase } from '../lib/supabaseClient'
import type { MCQOption, QuestionPart, TrueFalseOption } from '../types'
import { PART_TITLES, groupByPart } from './examParts'
import { fileExt } from './fileDownload'

export { fileExt }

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
  correct_answer?: string | null
  explanation_html?: string | null
}

/** 'source' = File đề thi (cột source_pdf_*), 'solution' = File lời giải chi tiết (cột solution_pdf_*) */
export type ExamFileKind = 'source' | 'solution'

export const ACCEPT_EXAM_FILE =
  '.pdf,.docx,.doc,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword'

const MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
}

export function isAcceptedExamFile(f: File): boolean {
  return ['pdf', 'docx', 'doc'].includes(fileExt(f.name))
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

function solutionBlock(q: PdfQuestion): string {
  let key = ''
  if (q.part === 'mcq' && q.correct_answer) key = `Chọn ${esc(q.correct_answer.trim().toUpperCase())}`
  else if (q.part === 'short_answer' && q.correct_answer) key = `Đáp số: ${esc(q.correct_answer)}`
  else if (q.part === 'true_false')
    key = ((q.options as TrueFalseOption[]) || [])
      .map((o) => `${esc(o.key)}) ${o.correct === true || String(o.correct) === 'true' ? 'Đúng' : 'Sai'}`)
      .join(' &nbsp; ')
  const ex = (q.explanation_html || '').trim()
  if (!key && !ex) return ''
  return (
    `<div style="margin:4px 0 0 12px;padding-left:8px;border-left:3px solid #999">` +
    (key ? `<div><b>Đáp án:</b> ${key}</div>` : '') +
    (ex ? `<div><b>Lời giải:</b> ${ex}</div>` : '') +
    `</div>`
  )
}

function questionBlock(q: PdfQuestion, label: string, withSolution = false): string {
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
  if (withSolution) body += solutionBlock(q)
  return `<div data-pdf-block style="margin-bottom:12px;break-inside:avoid">${body}</div>`
}

function buildExamHtml(title: string, questions: PdfQuestion[], subtitle?: string, withSolution = false): string {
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
        g.items.map(({ q, no }) => questionBlock(q, `Câu ${no}`, withSolution)).join(''),
    )
    .join('')
  return head + parts + `<div data-pdf-block style="text-align:center;margin-top:16px">— HẾT —</div>`
}

/**
 * Đổi thẻ riêng của MathJax (<mjx-mi>, <mjx-c>...) thành <span class="fx-mi">, <span class="fx-c">...
 * html2canvas coi mọi thẻ có dấu "-" là "custom element" và chép ~400 thuộc tính CSS cho TỪNG ký hiệu,
 * một đề có hàng chục nghìn ký hiệu nên rất chậm và tốn bộ nhớ. Thẻ <span> thì không bị vậy.
 * Trả về thẻ <style> đã đổi tên tương ứng (nơi gọi tự gỡ khi xong).
 */
function flattenMathTags(root: HTMLElement): HTMLStyleElement {
  const TAG = /(^|[\s,>+~(])mjx-([a-z][\w-]*)/g
  const style = document.createElement('style')
  const sheet = (document.getElementById('MJX-CHTML-styles') as HTMLStyleElement | null)?.sheet
  // Đọc từ cssRules: MathJax thêm quy tắc bằng insertRule nên textContent không đủ
  style.textContent = Array.from(sheet?.cssRules || [])
    .map((r) =>
      r instanceof CSSStyleRule
        ? `${r.selectorText.replace(TAG, '$1.fx-$2')} { ${r.style.cssText} }`
        : r instanceof CSSFontFaceRule
          ? '' // phông chữ đã được trang nạp sẵn
          : r.cssText,
    )
    .join('\n')
  document.head.appendChild(style)
  root.querySelectorAll('mjx-assistive-mml').forEach((n) => n.remove())
  const nodes = Array.from(root.querySelectorAll('*')).filter((n) => n.localName.startsWith('mjx-'))
  for (const n of nodes) {
    const span = document.createElement('span')
    for (const at of Array.from(n.attributes)) span.setAttribute(at.name, at.value)
    span.classList.add('fx-' + n.localName.slice(4))
    while (n.firstChild) span.appendChild(n.firstChild)
    n.replaceWith(span)
  }
  return style
}

async function typeset(el: HTMLElement) {
  const mj = window.MathJax
  for (let i = 0; i < 50 && !mj?.typesetPromise; i++) await new Promise((r) => setTimeout(r, 100))
  if (window.MathJax?.typesetPromise) await window.MathJax.typesetPromise([el])
}

/**
 * Dựng PDF từ danh sách câu hỏi.
 *  - mặc định: chỉ đề bài (KHÔNG đáp án, lời giải) -> File đề thi;
 *  - withSolution: true -> kèm đáp án + lời giải sau mỗi câu -> File lời giải chi tiết.
 */
export async function generateExamPdf(
  title: string,
  questions: PdfQuestion[],
  opts: { subtitle?: string; withSolution?: boolean; onProgress?: (msg: string) => void } = {},
): Promise<Blob> {
  const src = document.createElement('div')
  src.setAttribute('data-pdf-source', '')
  src.style.cssText =
    `position:absolute;left:-10000px;top:0;width:${PAGE_W - PAD * 2}px;background:#fff;color:#111;` +
    `font-family:"Times New Roman",Times,serif;font-size:16px;line-height:1.6;`
  src.innerHTML = buildExamHtml(
    opts.withSolution ? `${title} — LỜI GIẢI CHI TIẾT` : title,
    questions,
    opts.subtitle,
    !!opts.withSolution,
  )
  document.body.appendChild(src)
  let pageDiv: HTMLDivElement | null = null
  let mathStyle: HTMLStyleElement | null = null
  try {
    opts.onProgress?.('Đang dựng công thức...')
    await typeset(src)
    window.MathJax?.typesetClear?.([src]) // MathJax khỏi giữ tham chiếu tới bản dựng tạm
    mathStyle = flattenMathTags(src)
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
        // html2canvas nhân bản CẢ trang web cho mỗi lần chụp. Trang soạn đề chứa mọi ô soạn, công thức và ảnh
        // nhúng nên nhân bản hàng chục lần làm trình duyệt hết bộ nhớ và sập ("Aw, Snap!").
        // Chỉ giữ lại đúng tờ giấy đang chụp.
        ignoreElements: (el) => el.parentElement === document.body && el !== pageDiv,
        onclone: (doc) => {
          const st = doc.createElement('style')
          st.textContent = '.fx-container { overflow: visible !important; max-width: none !important; }' +
            // Đoạn nối của ngoặc lớn / mũi tên dài: html2canvas không hiểu "overflow: visible clip"
            // nên vẽ thành vạch kéo hết trang -> đổi sang hidden.
            '.fx-stretchy-v > .fx-ext, .fx-stretchy-h > .fx-ext { overflow: hidden !important; }'
          doc.head.appendChild(st)
        },
      })
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.9), 'JPEG', 0, 0, wMm, hMm)
      canvas.width = canvas.height = 0 // trả bộ nhớ ảnh (~14 MB/trang) ngay, không chờ trình duyệt dọn
      document.body.removeChild(pageDiv)
      pageDiv = null
    }
    return pdf.output('blob')
  } finally {
    if (pageDiv?.parentNode) pageDiv.parentNode.removeChild(pageDiv)
    if (src.parentNode) src.parentNode.removeChild(src)
    mathStyle?.remove()
  }
}

const COLS: Record<ExamFileKind, { url: string; path: string; gen: string }> = {
  source: { url: 'source_pdf_url', path: 'source_pdf_path', gen: 'source_pdf_generated' },
  solution: { url: 'solution_pdf_url', path: 'solution_pdf_path', gen: 'solution_pdf_generated' },
}

/**
 * Tải file đề / file lời giải (PDF hoặc Word) lên Storage và ghi link vào bảng exams.
 * Đường dẫn: <teacher_id>/<exam_id>/<source|solution>-<mã ngẫu nhiên>.<pdf|docx> — không đoán được.
 * Xoá file cũ cùng loại nếu có.
 */
export async function uploadExamFile(
  examId: string,
  teacherId: string,
  kind: ExamFileKind,
  file: Blob,
  opts: { generated?: boolean; fileName?: string; oldPath?: string | null } = {},
): Promise<{ url: string; path: string }> {
  if (file.size > 50 * 1024 * 1024) throw new Error('File quá 50 MB.')
  const ext = opts.fileName ? fileExt(opts.fileName) : 'pdf'
  if (!MIME_BY_EXT[ext]) throw new Error('Chỉ nhận file PDF (.pdf) hoặc Word (.docx, .doc).')
  const path = `${teacherId}/${examId}/${kind}-${uuid()}.${ext}`
  const { error: upErr } = await supabase.storage
    .from(EXAM_PDF_BUCKET)
    .upload(path, file, { contentType: MIME_BY_EXT[ext], upsert: false, cacheControl: '31536000' }) // đường dẫn đổi mỗi lần thay file -> CDN giữ 1 năm
  if (upErr) {
    const hint = /bucket/i.test(upErr.message)
      ? ' — chưa có bucket "exam-files": chạy supabase/schema_exam_files.sql'
      : /mime|type/i.test(upErr.message)
        ? ' — bucket chưa cho phép file Word: chạy lại supabase/schema_exam_files.sql'
        : ''
    throw new Error('Không tải được file lên: ' + upErr.message + hint)
  }
  const { data } = supabase.storage.from(EXAM_PDF_BUCKET).getPublicUrl(path)
  const url = data.publicUrl
  const c = COLS[kind]
  const { error: dbErr } = await supabase
    .from('exams')
    .update({ [c.url]: url, [c.path]: path, [c.gen]: !!opts.generated })
    .eq('id', examId)
  if (dbErr) {
    await supabase.storage.from(EXAM_PDF_BUCKET).remove([path])
    throw new Error('Không lưu được link file: ' + dbErr.message + ' (đã chạy supabase/schema_exam_files.sql chưa?)')
  }
  if (opts.oldPath && opts.oldPath !== path) await supabase.storage.from(EXAM_PDF_BUCKET).remove([opts.oldPath])
  return { url, path }
}

export async function removeExamFile(examId: string, kind: ExamFileKind, path?: string | null) {
  if (path) await supabase.storage.from(EXAM_PDF_BUCKET).remove([path])
  const c = COLS[kind]
  const { error } = await supabase
    .from('exams')
    .update({ [c.url]: null, [c.path]: null, [c.gen]: false })
    .eq('id', examId)
  if (error) throw new Error(error.message)
}

/** Giữ tương thích bản trước: tải File đề thi dạng PDF. */
export function uploadExamPdf(examId: string, teacherId: string, file: Blob, generated: boolean, oldPath?: string | null) {
  return uploadExamFile(examId, teacherId, 'source', file, { generated, oldPath })
}
