import { ChangeEvent, useState } from 'react'
import { PdfQuestion, generateExamPdf, removeExamPdf, uploadExamPdf } from '../utils/examPdf'

export interface ExamPdfState {
  url: string | null
  path: string | null
  generated: boolean
}

interface Props {
  examId: string
  teacherId: string
  title: string
  questions: PdfQuestion[]
  pdf: ExamPdfState
  onChange: (next: ExamPdfState) => void
}

/**
 * Khung "File PDF đề thi" ở trang Sửa đề: xem trước, tải file PDF gốc thay thế,
 * tạo lại PDF từ câu hỏi (không đáp án), hoặc gỡ file. Học sinh chỉ tải được sau khi nộp bài.
 */
export default function ExamPdfPanel({ examId, teacherId, title, questions, pdf, onChange }: Props) {
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  async function run(label: string, fn: () => Promise<void>) {
    setErr(null)
    setBusy(label)
    try {
      await fn()
    } catch (e) {
      setErr((e as Error).message || String(e))
    } finally {
      setBusy(null)
    }
  }

  function onPick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) return setErr('Chỉ nhận file .pdf')
    run('Đang tải file PDF lên...', async () => {
      const r = await uploadExamPdf(examId, teacherId, file, false, pdf.path)
      onChange({ url: r.url, path: r.path, generated: false })
    })
  }

  function onGenerate() {
    if (questions.length === 0) return setErr('Đề chưa có câu hỏi.')
    if (pdf.url && !pdf.generated && !window.confirm('Đề đang dùng file PDF gốc cô tải lên. Thay bằng PDF tạo từ câu hỏi?')) return
    run('Đang tạo PDF...', async () => {
      const blob = await generateExamPdf(title || 'Đề thi', questions, { onProgress: setBusy })
      const r = await uploadExamPdf(examId, teacherId, blob, true, pdf.path)
      onChange({ url: r.url, path: r.path, generated: true })
    })
  }

  function onRemove() {
    if (!window.confirm('Gỡ file PDF của đề này? Học sinh sẽ không tải được nữa.')) return
    run('Đang gỡ...', async () => {
      await removeExamPdf(examId, pdf.path)
      onChange({ url: null, path: null, generated: false })
    })
  }

  return (
    <div className="card">
      <h2>File PDF đề thi (học sinh tải sau khi nộp bài)</h2>
      <p style={{ fontSize: 13, marginTop: 0 }}>
        Học sinh chỉ thấy nút <b>"Tải đề thi PDF (để làm lại)"</b> sau khi đã nộp bài đề này. File chỉ gồm đề bài, không
        có đáp án và lời giải.
      </p>
      {pdf.url ? (
        <p style={{ fontSize: 13 }}>
          Đang dùng: <b>{pdf.generated ? 'PDF tạo tự động từ câu hỏi' : 'File PDF gốc cô tải lên'}</b> ·{' '}
          <a href={pdf.url} target="_blank" rel="noreferrer">
            👁 Xem trước
          </a>
          {pdf.generated && (
            <span style={{ color: 'var(--muted)' }}> · tự tạo lại mỗi lần lưu đề (để khớp nội dung đã sửa)</span>
          )}
        </p>
      ) : (
        <p style={{ fontSize: 13, color: 'var(--warn)' }}>Chưa có file PDF — học sinh chưa tải được đề.</p>
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <label className="btn secondary" style={{ display: 'inline-flex', cursor: busy ? 'default' : 'pointer' }}>
          📎 {pdf.url ? 'Thay bằng file PDF khác' : 'Tải file PDF gốc lên'}
          <input type="file" accept="application/pdf,.pdf" style={{ display: 'none' }} disabled={!!busy} onChange={onPick} />
        </label>
        <button type="button" className="btn secondary" onClick={onGenerate} disabled={!!busy}>
          🧾 {pdf.url && pdf.generated ? 'Tạo lại PDF từ câu hỏi' : 'Tạo PDF từ câu hỏi (không đáp án)'}
        </button>
        {pdf.url && (
          <button type="button" className="btn danger" onClick={onRemove} disabled={!!busy}>
            Gỡ file PDF
          </button>
        )}
      </div>
      {busy && <p style={{ fontSize: 13 }}>⏳ {busy}</p>}
      {err && <p style={{ fontSize: 13, color: 'var(--danger)' }}>{err}</p>}
    </div>
  )
}
