import { useState } from 'react'
import { downloadPdfFromUrl, fileExt } from '../utils/fileDownload'

interface Props {
  title: string
  sourceUrl: string | null
  solutionUrl: string | null
  error?: string | null
  compact?: boolean
  /** Chú thích dưới 2 nút khi chưa có link (VD chưa tới giờ mở đáp án) */
  solutionNote?: string
  /** Đề cũ chưa đính kèm file đề: nút thay thế (VD tự tạo PDF từ câu hỏi trên web) */
  fallback?: { label: string; busy: boolean; onClick: () => void }
}

const NOTE = 'Giáo viên chưa đính kèm file cho đề này'

/**
 * 2 nút tải cho học sinh ĐÃ nộp bài: File Đề thi & File Lời giải chi tiết.
 * Không có file -> vẫn hiện nút MỜ kèm chú thích (không ẩn mất gây khó hiểu).
 * Chỉ render component này khi học sinh đã nộp bài; URL cũng chỉ được máy chủ trả sau khi nộp.
 */
export default function ExamFileButtons({ title, sourceUrl, solutionUrl, error, compact, fallback, solutionNote }: Props) {
  const [busy, setBusy] = useState<string | null>(null)

  async function dl(kind: 'source' | 'solution', url: string) {
    setBusy(kind)
    try {
      await downloadPdfFromUrl(url, kind === 'source' ? title : `${title} - Loi giai chi tiet`)
    } finally {
      setBusy(null)
    }
  }

  const fs = compact ? 13 : 14
  const btn = (kind: 'source' | 'solution', url: string | null, label: string, note = NOTE) => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <button
        type="button"
        className={kind === 'source' ? 'btn' : 'btn secondary'}
        style={{ fontSize: fs, opacity: url ? 1 : 0.5, cursor: url ? 'pointer' : 'not-allowed' }}
        disabled={!url || busy === kind}
        title={url ? undefined : note}
        onClick={() => url && dl(kind, url)}
      >
        {busy === kind ? '⏳ Đang tải...' : `${label}${url ? ` (${fileExt(url).toUpperCase()})` : ''}`}
      </button>
      {!url && <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>{note}</span>}
    </div>
  )

  return (
    <div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        {btn('source', sourceUrl, '📄 Tải đề gốc (chỉ đề)', solutionNote)}
        {btn('solution', solutionUrl, '📘 Tải file Lời giải chi tiết', solutionNote)}
        {fallback && (
          <button type="button" className="btn secondary" style={{ fontSize: fs }} disabled={fallback.busy} onClick={fallback.onClick}>
            {fallback.label}
          </button>
        )}
      </div>
      {error && <div style={{ fontSize: 12, color: 'var(--danger)', marginTop: 4 }}>{error}</div>}
    </div>
  )
}
