import { ChangeEvent, useState } from 'react'
import { confirmExamOnlyFile } from '../utils/checkExamOnlyFile'
import {
  ACCEPT_EXAM_FILE,
  ExamFileKind,
  PdfQuestion,
  fileExt,
  generateExamPdf,
  isAcceptedExamFile,
  removeExamFile,
  uploadExamFile,
} from '../utils/examPdf'

export interface ExamFileState {
  url: string | null
  path: string | null
  generated: boolean
}
/** Giữ tên cũ cho tương thích */
export type ExamPdfState = ExamFileState

export interface ExamFilesState {
  source: ExamFileState
  solution: ExamFileState
}

export const EMPTY_FILE: ExamFileState = { url: null, path: null, generated: false }

interface Props {
  examId: string
  teacherId: string
  title: string
  questions: PdfQuestion[]
  files: ExamFilesState
  onChange: (next: ExamFilesState) => void
}

const META: Record<ExamFileKind, { label: string; icon: string; desc: string; genLabel: string }> = {
  source: {
    label: 'Ô 1 · File chỉ đề (không đáp án)',
    icon: '📄',
    desc: 'Chỉ đề bài, để học sinh in ra làm lại. Nhận PDF hoặc Word.',
    genLabel: 'Tạo PDF đề từ câu hỏi (không đáp án)',
  },
  solution: {
    label: 'Ô 2 · File Lời giải chi tiết',
    icon: '📘',
    desc: 'Đáp án và lời giải để học sinh đối chiếu cách giải. Nhận PDF hoặc Word.',
    genLabel: 'Tạo PDF lời giải từ câu hỏi (đáp án + lời giải)',
  },
}

function FileSlot({
  kind,
  examId,
  teacherId,
  title,
  questions,
  file,
  onChange,
}: {
  kind: ExamFileKind
  examId: string
  teacherId: string
  title: string
  questions: PdfQuestion[]
  file: ExamFileState
  onChange: (f: ExamFileState) => void
}) {
  const m = META[kind]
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

  async function onPick(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    if (!isAcceptedExamFile(f)) return setErr('Chỉ nhận file .pdf, .docx hoặc .doc')
    if (kind === 'source' && !(await confirmExamOnlyFile(f))) return
    run('Đang tải file lên...', async () => {
      const r = await uploadExamFile(examId, teacherId, kind, f, { fileName: f.name, oldPath: file.path })
      onChange({ url: r.url, path: r.path, generated: false })
    })
  }

  function onGenerate() {
    if (questions.length === 0) return setErr('Đề chưa có câu hỏi.')
    if (file.url && !file.generated && !window.confirm('Ô này đang dùng file cô tải lên. Thay bằng PDF tạo từ câu hỏi?')) return
    run('Đang tạo PDF...', async () => {
      const blob = await generateExamPdf(title || 'Đề thi', questions, {
        withSolution: kind === 'solution',
        onProgress: setBusy,
      })
      const r = await uploadExamFile(examId, teacherId, kind, blob, { generated: true, oldPath: file.path })
      onChange({ url: r.url, path: r.path, generated: true })
    })
  }

  function onRemove() {
    if (!window.confirm(`Gỡ ${m.label.replace(/^Ô \d · /, '').toLowerCase()}? Học sinh sẽ không tải được nữa.`)) return
    run('Đang gỡ...', async () => {
      await removeExamFile(examId, kind, file.path)
      onChange({ url: null, path: null, generated: false })
    })
  }

  return (
    <div style={{ border: '1px solid var(--border, var(--border))', borderRadius: 10, padding: 12, flex: '1 1 300px' }}>
      <div style={{ fontWeight: 700 }}>
        {m.icon} {m.label}
      </div>
      <div style={{ fontSize: 12.5, color: 'var(--muted)', marginBottom: 6 }}>{m.desc}</div>
      {file.url ? (
        <div style={{ fontSize: 13, marginBottom: 6 }}>
          ✅ Đã đính kèm{' '}
          <b>
            {file.generated ? 'PDF tạo tự động' : `file ${fileExt(file.url).toUpperCase()} cô tải lên`}
          </b>{' '}
          ·{' '}
          <a href={file.url} target="_blank" rel="noreferrer">
            👁 Xem trước
          </a>
          {file.generated && (
            <div style={{ fontSize: 12, color: 'var(--muted)' }}>Tự tạo lại mỗi lần lưu đề để khớp nội dung đã sửa.</div>
          )}
        </div>
      ) : (
        <div style={{ fontSize: 13, color: 'var(--warn)', marginBottom: 6 }}>Chưa đính kèm — học sinh sẽ thấy nút mờ.</div>
      )}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <label className="btn secondary" style={{ display: 'inline-flex', cursor: busy ? 'default' : 'pointer', fontSize: 13 }}>
          📎 {file.url ? 'Thay file khác' : 'Tải file lên (PDF/Word)'}
          <input type="file" accept={ACCEPT_EXAM_FILE} style={{ display: 'none' }} disabled={!!busy} onChange={onPick} />
        </label>
        <button type="button" className="btn secondary" style={{ fontSize: 13 }} onClick={onGenerate} disabled={!!busy}>
          🧾 {file.url && file.generated ? 'Tạo lại PDF' : m.genLabel}
        </button>
        {file.url && (
          <button type="button" className="btn danger" style={{ fontSize: 13 }} onClick={onRemove} disabled={!!busy}>
            Gỡ
          </button>
        )}
      </div>
      {busy && <p style={{ fontSize: 13, margin: '6px 0 0' }}>⏳ {busy}</p>}
      {err && <p style={{ fontSize: 13, color: 'var(--danger)', margin: '6px 0 0' }}>{err}</p>}
    </div>
  )
}

/**
 * Khung "Tài liệu đính kèm" ở trang Sửa đề: 2 ô tách biệt — File Đề thi & File Lời giải chi tiết.
 * Mỗi ô: tải lên bổ sung / thay thế (PDF hoặc Word), xem trước, tạo PDF từ câu hỏi, gỡ.
 * Học sinh chỉ nhận link sau khi đã nộp bài (RPC get_exam_files / list_submitted_exam_files).
 */
export default function ExamPdfPanel({ examId, teacherId, title, questions, files, onChange }: Props) {
  return (
    <div className="card">
      <h2>Tài liệu đính kèm cho học sinh </h2>
      <p style={{ fontSize: 13, marginTop: 0 }}>
        Học sinh <b>chưa nộp bài</b> không nhận được link của cả hai file. Nút tải hiện ở trang Kết quả và trang chủ khi đề mở
        đáp án, theo lựa chọn ở mục <b>"Xem đáp án & chống gian lận"</b>.
      </p>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <FileSlot
          kind="source"
          examId={examId}
          teacherId={teacherId}
          title={title}
          questions={questions}
          file={files.source}
          onChange={(f) => onChange({ ...files, source: f })}
        />
        <FileSlot
          kind="solution"
          examId={examId}
          teacherId={teacherId}
          title={title}
          questions={questions}
          file={files.solution}
          onChange={(f) => onChange({ ...files, solution: f })}
        />
      </div>
    </div>
  )
}
