import { useState } from 'react'
import { Question, MCQOption, TrueFalseOption } from '../types'
import { SimilarVariant, fetchSimilarForStudent } from '../utils/generateSimilar'
import { scoreQuestion } from '../utils/scoring'
import MathRenderer from './MathRenderer'

export default function SimilarPracticeWidget({
  original,
  examId,
  studentId,
  highlight,
}: {
  original: Pick<Question, 'id' | 'part'>
  examId: string
  studentId: string
  /** Câu làm sai: nút nổi bật hơn */
  highlight?: boolean
}) {
  const [seen, setSeen] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [variant, setVariant] = useState<SimilarVariant | null>(null)

  const [mcqPick, setMcqPick] = useState<string | null>(null)
  const [tfPick, setTfPick] = useState<Record<string, boolean>>({})
  const [saPick, setSaPick] = useState('')
  const [checked, setChecked] = useState(false)

  async function generate() {
    setLoading(true)
    setError(null)
    setChecked(false)
    setMcqPick(null)
    setTfPick({})
    setSaPick('')
    try {
      const r = await fetchSimilarForStudent(examId, studentId, original.id, seen)
      if (r.id) setSeen((s) => [...s, r.id!])
      setVariant(r.variant)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }

  if (!variant) {
    return (
      <div style={{ marginTop: 8 }}>
        <button type="button" className={highlight ? 'btn' : 'btn secondary'} onClick={generate} disabled={loading}>
          {loading ? 'Đang tạo câu tương tự...' : '🔁 Sinh câu tương tự'}
        </button>
        {error && (
          <p style={{ color: 'var(--danger)', fontSize: 12.5, marginTop: 6 }}>
            {error}
          </p>
        )}
      </div>
    )
  }

  const isCorrectMcq = mcqPick === variant.correct_answer
  // Chấm như bài thi thật: 1,5 = 1.5 = 3/2
  const isCorrectSa =
    original.part === 'short_answer' &&
    scoreQuestion({ ...variant, part: 'short_answer', points: 1 } as unknown as Question, saPick, 'ministry_partial') > 0

  return (
    <div className="card" style={{ background: 'var(--soft)', marginTop: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <b style={{ fontSize: 13 }}>🔁 Câu luyện tương tự</b>
        <button type="button" className="btn secondary" style={{ padding: '4px 10px' }} onClick={generate} disabled={loading}>
          {loading ? 'Đang tạo...' : 'Tạo câu khác'}
        </button>
      </div>

      {!variant.changed_numbers && (
        <p style={{ fontSize: 12, color: 'var(--muted)' }}>
          Câu này không có số liệu để đổi nên giữ gần như câu gốc.
        </p>
      )}

      <MathRenderer html={variant.content_html} />

      {original.part === 'mcq' && (
        <div>
          {(variant.options as MCQOption[]).map((opt) => {
            const picked = mcqPick === opt.key
            const showRight = checked && opt.key === variant.correct_answer
            const showWrong = checked && picked && opt.key !== variant.correct_answer
            return (
              <div
                key={opt.key}
                className="tf-row"
                style={{ cursor: checked ? 'default' : 'pointer', background: showRight ? 'var(--success-light)' : showWrong ? 'var(--danger-light)' : picked ? 'var(--primary-light)' : undefined }}
                onClick={() => !checked && setMcqPick(opt.key)}
              >
                <b>{opt.key}.</b> <MathRenderer html={opt.html} />
              </div>
            )
          })}
          <button type="button" className="btn" disabled={!mcqPick || checked} onClick={() => setChecked(true)}>
            Kiểm tra
          </button>
          {checked && <span className={`badge ${isCorrectMcq ? 'correct' : 'wrong'}`} style={{ marginLeft: 8 }}>{isCorrectMcq ? '✓ Đúng' : `✗ Sai — đáp án đúng: ${variant.correct_answer}`}</span>}
        </div>
      )}

      {original.part === 'true_false' && (
        <div>
          {(variant.options as TrueFalseOption[]).map((opt) => (
            <div key={opt.key} className="tf-row">
              <b>{opt.key})</b> <MathRenderer html={opt.html} />
              <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className={`btn ${tfPick[opt.key] === true ? '' : 'secondary'}`}
                  style={{ padding: '4px 10px' }}
                  disabled={checked}
                  onClick={() => setTfPick((p) => ({ ...p, [opt.key]: true }))}
                >
                  Đúng
                </button>
                <button
                  type="button"
                  className={`btn ${tfPick[opt.key] === false ? '' : 'secondary'}`}
                  style={{ padding: '4px 10px' }}
                  disabled={checked}
                  onClick={() => setTfPick((p) => ({ ...p, [opt.key]: false }))}
                >
                  Sai
                </button>
                {checked && (
                  <span className={`badge ${tfPick[opt.key] === opt.correct ? 'correct' : 'wrong'}`}>
                    {tfPick[opt.key] === opt.correct ? '✓' : `✗ (đúng: ${opt.correct ? 'Đúng' : 'Sai'})`}
                  </span>
                )}
              </div>
            </div>
          ))}
          <button type="button" className="btn" disabled={checked} onClick={() => setChecked(true)}>
            Kiểm tra
          </button>
        </div>
      )}

      {original.part === 'short_answer' && (
        <div>
          <input value={saPick} onChange={(e) => setSaPick(e.target.value)} disabled={checked} placeholder="Nhập đáp số" style={{ maxWidth: 220 }} />
          <button type="button" className="btn" disabled={!saPick || checked} onClick={() => setChecked(true)}>
            Kiểm tra
          </button>
          {checked && <span className={`badge ${isCorrectSa ? 'correct' : 'wrong'}`} style={{ marginLeft: 8 }}>{isCorrectSa ? '✓ Đúng' : `✗ Sai — đáp án đúng: ${variant.correct_answer}`}</span>}
        </div>
      )}

      {original.part === 'essay' && !checked && (
        <button type="button" className="btn" onClick={() => setChecked(true)}>
          Xem lời giải
        </button>
      )}

      {checked && variant.explanation_html && (
        <div className="explanation">
          <b>Lời giải:</b>
          <MathRenderer html={variant.explanation_html} />
        </div>
      )}

      <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6 }}>
        ⚠️ Câu này do AI tạo tự động — nếu thấy đáp án vô lý, báo lại cho giáo viên.
      </p>
      {error && <p style={{ color: 'var(--danger)', fontSize: 12 }}>{error}</p>}
    </div>
  )
}
