import { EssayAnswerView } from '../types'
import MathRenderer from './MathRenderer'

/** Ảnh bài làm (bấm để mở to ở tab mới). */
export function EssayImages({ essay }: { essay: Pick<EssayAnswerView, 'images'> }) {
  if (!essay.images.length) return <p style={{ fontSize: 13 }}>(Không có ảnh bài làm)</p>
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '8px 0' }}>
      {essay.images.map((im, i) => (
        <a key={im.path} href={im.url} target="_blank" rel="noreferrer" title={`Trang ${i + 1} — bấm để xem to`}>
          <img
            src={im.url}
            alt={`Bài làm trang ${i + 1}`}
            style={{ width: 120, height: 160, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--border-strong)' }}
          />
        </a>
      ))}
    </div>
  )
}

/**
 * Kết quả chấm 1 câu tự luận: điểm, chấm theo từng bước, các lỗi sai + cách sửa, nhận xét.
 * Nội dung AI trả về đã được máy chủ escape HTML (chỉ còn chữ + LaTeX) nên render an toàn.
 */
export default function EssayFeedbackView({ essay, maxPoints }: { essay: EssayAnswerView; maxPoints: number }) {
  if (essay.status === 'pending' || essay.status === 'grading')
    return <p style={{ fontSize: 13 }}>⏳ AI đang chấm bài này... (thường mất 10–40 giây)</p>
  if (essay.status === 'error')
    return (
      <p style={{ fontSize: 13, color: 'var(--danger)' }}>
        Chưa chấm được: {essay.error_message || 'lỗi không xác định'}. Hệ thống sẽ thử chấm lại; giáo viên cũng có thể
        chấm tay.
      </p>
    )

  const fb = essay.ai_feedback || {}
  const teacherOverride = essay.teacher_score !== null && essay.teacher_score !== undefined

  return (
    <div>
      <p style={{ margin: '6px 0' }}>
        {teacherOverride ? (
          <>
            Điểm giáo viên chấm: <b>{essay.teacher_score}</b>/{maxPoints}
            {essay.ai_score !== null && (
              <span style={{ color: 'var(--muted)', fontSize: 12.5 }}> (AI chấm: {essay.ai_score})</span>
            )}
          </>
        ) : (
          <>
            Điểm AI chấm: <b>{essay.ai_score ?? 0}</b>/{maxPoints}{' '}
            <span style={{ color: 'var(--muted)', fontSize: 12.5 }}>— giáo viên có thể điều chỉnh</span>
          </>
        )}
      </p>
      {essay.teacher_comment && (
        <div className="explanation">
          <b>Nhận xét của giáo viên:</b> {essay.teacher_comment}
        </div>
      )}

      {fb.steps && fb.steps.length > 0 && (
        <table className="list" style={{ fontSize: 13 }}>
          <thead>
            <tr>
              <th>Bước</th>
              <th>Điểm</th>
              <th>Nhận xét</th>
            </tr>
          </thead>
          <tbody>
            {fb.steps.map((st, i) => (
              <tr key={i}>
                <td>
                  <MathRenderer html={st.description} />
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <span className={`badge ${st.awarded >= st.max ? 'correct' : st.awarded <= 0 ? 'wrong' : 'warn'}`}>
                    {st.awarded}/{st.max}
                  </span>
                </td>
                <td>
                  <MathRenderer html={st.comment || ''} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {fb.errors && fb.errors.length > 0 && (
        <div className="explanation" style={{ background: 'var(--danger-light)' }}>
          <b>Lỗi sai và cách sửa:</b>
          <ol style={{ margin: '6px 0 0', paddingLeft: 20 }}>
            {fb.errors.map((er, i) => (
              <li key={i} style={{ marginBottom: 6 }}>
                {er.where && (
                  <>
                    <i>
                      <MathRenderer html={er.where} />
                    </i>
                    :{' '}
                  </>
                )}
                <MathRenderer html={er.error} />
                {er.fix && (
                  <div style={{ color: 'var(--success)' }}>
                    → Sửa: <MathRenderer html={er.fix} />
                  </div>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}

      {fb.comment && (
        <div className="explanation">
          <b>Nhận xét:</b> <MathRenderer html={fb.comment} />
        </div>
      )}
    </div>
  )
}
