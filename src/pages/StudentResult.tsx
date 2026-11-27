import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient'
import { useAuth } from '../context/AuthContext'
import { EssayAnswerView, ExamFilesForStudent, Question, ScoringMethod, StudentAnswer, MCQOption, TrueFalseOption } from '../types'
import { normalizeMcqKey, scoreQuestion } from '../utils/scoring'
import { downloadPdfFromUrl, generateExamPdf } from '../utils/examPdf'
import ExamFileButtons from '../components/ExamFileButtons'
import MathRenderer from '../components/MathRenderer'
import SimilarPracticeWidget from '../components/SimilarPracticeWidget'
import EssayFeedbackView, { EssayImages } from '../components/EssayFeedbackView'
import { PART_TITLES, groupByPart, hasEssay as examHasEssay, round2 } from '../utils/examParts'
import { essayEffectiveScore, gradePending, listEssays } from '../utils/essayApi'

interface AttemptView {
  status: string
  answers: Record<string, StudentAnswer> | null
  score: number | null
  objective_score: number | null
  essay_score: number | null
}

const POLL_MS = 8000
const MAX_POLLS = 20

export default function StudentResult() {
  const { examId } = useParams()
  const { student } = useAuth()
  const [questions, setQuestions] = useState<Question[]>([])
  const [attempt, setAttempt] = useState<AttemptView | null>(null)
  const [scoringMethod, setScoringMethod] = useState<ScoringMethod>('ministry_partial')
  const [essays, setEssays] = useState<EssayAnswerView[]>([])
  const [gradingNote, setGradingNote] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  // File đính kèm: máy chủ chỉ trả URL khi học sinh ĐÃ nộp bài (RPC get_exam_files)
  const [files, setFiles] = useState<{ source: string | null; solution: string | null }>({ source: null, solution: null })
  const [serverSubmitted, setServerSubmitted] = useState(false)
  const [filesErr, setFilesErr] = useState<string | null>(null)
  const [examTitle, setExamTitle] = useState('')
  const [genBusy, setGenBusy] = useState<string | null>(null)
  const gradingStarted = useRef(false)
  const polls = useRef(0)

  async function loadAttempt() {
    const { data } = await supabase.rpc('get_my_attempt', { p_exam_id: examId, p_student_id: student!.id }).single()
    setAttempt((data as AttemptView) || null)
  }

  async function loadEssays(): Promise<EssayAnswerView[]> {
    try {
      const list = await listEssays(examId!, student!.id)
      setEssays(list)
      return list
    } catch (e) {
      setGradingNote('Không tải được kết quả tự luận: ' + (e as Error).message)
      return []
    }
  }

  useEffect(() => {
    let cancelled = false
    let pollTimer: ReturnType<typeof setTimeout> | null = null

    async function poll() {
      if (cancelled) return
      const list = await loadEssays()
      await loadAttempt()
      const waiting = list.some((e) => e.status === 'grading' || e.status === 'pending')
      if (waiting && polls.current++ < MAX_POLLS) pollTimer = setTimeout(poll, POLL_MS)
      else if (!waiting) setGradingNote(null)
    }

    async function load() {
      const [{ data: examInfo }, { data: qs }] = await Promise.all([
        supabase.rpc('get_exam_info', { p_exam_id: examId }).single(),
        supabase.rpc('get_exam_questions', { p_exam_id: examId, p_student_id: student!.id }),
      ])
      await loadAttempt()
      // File đề + lời giải: máy chủ chỉ trả URL khi học sinh ĐÃ nộp bài; chưa nộp -> null.
      const { data: f, error: fErr } = await supabase
        .rpc('get_exam_files', { p_exam_id: examId, p_student_id: student!.id })
        .maybeSingle()
      if (fErr) {
        // Trước đây lỗi này bị nuốt im lặng -> nút tải biến mất mà không ai biết vì sao
        console.error('get_exam_files', fErr)
        setFilesErr('Chưa lấy được file đính kèm (' + fErr.message + ').')
      } else {
        const ff = f as ExamFilesForStudent | null
        setServerSubmitted(!!ff?.has_submitted)
        setFiles({ source: ff?.source_url || null, solution: ff?.solution_url || null })
      }
      setExamTitle(((examInfo as { title?: string } | null)?.title) || 'de-thi')
      const qList = (qs as Question[]) || []
      setScoringMethod(((examInfo as { scoring_method?: ScoringMethod } | null)?.scoring_method) || 'ministry_partial')
      setQuestions(qList)
      setLoading(false)

      if (!examHasEssay(qList)) return
      const list = await loadEssays()
      if (cancelled) return

      // Bài tự luận chưa chấm (vừa nộp) hoặc chấm lỗi -> nhờ AI chấm ngay
      const todo = list.filter((e) => e.status === 'pending' || e.status === 'error')
      if (todo.length > 0 && !gradingStarted.current) {
        gradingStarted.current = true
        setGradingNote(`🤖 AI đang chấm ${todo.length} câu tự luận... (thường mất 10–60 giây, đừng đóng trang)`)
        const r = await gradePending(
          todo.map((e) => ({ examId: examId!, studentId: student!.id, questionId: e.question_id })),
          { concurrency: 2 },
        )
        if (cancelled) return
        setGradingNote(
          r.failed > 0
            ? `AI chưa chấm xong ${r.failed} câu (có thể đang quá tải). Hệ thống sẽ chấm lại — bạn quay lại trang này sau ít phút, hoặc giáo viên sẽ chấm.`
            : null,
        )
      }
      await poll()
    }
    load()
    return () => {
      cancelled = true
      if (pollTimer) clearTimeout(pollTimer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examId, student])

  if (loading) return <div className="container">Đang tải...</div>

  const answers = (attempt?.answers as Record<string, StudentAnswer>) || {}
  const essayExam = examHasEssay(questions)
  const maxPoints = round2(questions.reduce((a, q) => a + Number(q.points), 0))
  const score = attempt?.score ?? null
  const essayByQ = new Map(essays.map((e) => [e.question_id, e]))
  const essayWaiting = essays.some((e) => e.status !== 'graded')

  function renderObjective(q: Question, label: string) {
    const ans = answers[q.id]
    const got = scoreQuestion(q, ans, scoringMethod)
    const keyMcq = normalizeMcqKey(q.correct_answer)
    const ansMcq = normalizeMcqKey(ans)
    const isFullMark = got >= q.points - 1e-9
    const isZero = got <= 1e-9
    // Câu Đúng/Sai chấm điểm từng phần — không nên tô đỏ tuyệt đối khi
    // học sinh đã đúng một phần (ví dụ 3/4 ý đúng = 0.5đ, không phải "sai").
    const badgeClass = isFullMark ? 'correct' : isZero ? 'wrong' : 'warn'

    return (
      <div className="question-block" key={q.id}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <b>{label}</b>
          <span className={`badge ${badgeClass}`}>
            {round2(got)}/{q.points} điểm
          </span>
        </div>
        <MathRenderer html={q.content_html} />

        {q.part === 'mcq' && (
          <div>
            {((q.options as MCQOption[]) || []).map((opt) => (
              <div
                key={opt.key}
                className="tf-row"
                style={{
                  background: opt.key === keyMcq ? '#dcfce7' : opt.key === ansMcq ? '#fee2e2' : undefined,
                }}
              >
                <b>{opt.key}.</b> <MathRenderer html={opt.html} />
                {opt.key === ansMcq && <span className="badge">Bạn chọn</span>}
                {opt.key === keyMcq && <span className="badge correct">Đáp án đúng</span>}
              </div>
            ))}
          </div>
        )}

        {q.part === 'true_false' && (
          <div>
            {((q.options as TrueFalseOption[]) || []).map((opt) => {
              const current = (ans as Record<string, boolean>) || {}
              const studentChoice = current[opt.key]
              const correctChoice = !!opt.correct
              const isRight = studentChoice === correctChoice
              return (
                <div key={opt.key} className="tf-row">
                  <b>{opt.key})</b> <MathRenderer html={opt.html} />
                  <span style={{ marginLeft: 'auto' }}>
                    Bạn chọn: <b>{studentChoice === undefined ? '(bỏ trống)' : studentChoice ? 'Đúng' : 'Sai'}</b> · Đáp
                    án: <b>{correctChoice ? 'Đúng' : 'Sai'}</b>{' '}
                    <span className={`badge ${isRight ? 'correct' : 'wrong'}`}>{isRight ? '✓' : '✗'}</span>
                  </span>
                </div>
              )
            })}
          </div>
        )}

        {q.part === 'short_answer' && (
          <p>
            Bạn trả lời: <b>{(ans as string) || '(bỏ trống)'}</b> · Đáp án đúng: <b>{q.correct_answer}</b>
          </p>
        )}

        {q.explanation_html && (
          <div className="explanation">
            <b>Lời giải chi tiết:</b>
            <MathRenderer html={q.explanation_html} />
          </div>
        )}

        <SimilarPracticeWidget original={q} />
      </div>
    )
  }

  function renderEssay(q: Question, label: string) {
    const es = essayByQ.get(q.id)
    const got = es && es.status === 'graded' ? essayEffectiveScore(es, Number(q.points)) : null
    return (
      <div className="question-block" key={q.id}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <b>{label}</b>
          <span className={`badge ${got === null ? '' : got >= q.points - 1e-9 ? 'correct' : got <= 1e-9 ? 'wrong' : 'warn'}`}>
            {got === null ? 'đang chấm' : `${got}/${q.points} điểm`}
          </span>
        </div>
        <MathRenderer html={q.content_html} />
        {es ? (
          <>
            <EssayImages essay={es} />
            <EssayFeedbackView essay={es} maxPoints={Number(q.points)} />
          </>
        ) : (
          <p style={{ fontSize: 13 }}>Không có dữ liệu bài làm.</p>
        )}
        {q.explanation_html && (
          <div className="explanation">
            <b>Lời giải / Hướng dẫn chấm:</b>
            <MathRenderer html={q.explanation_html} />
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="container">
      <div className="card">
        <h2>Kết quả bài thi</h2>
        {attempt?.status !== 'submitted' ? (
          <p>Bạn chưa nộp bài thi này.</p>
        ) : (
          <>
            <p style={{ fontSize: 22, margin: '0 0 6px' }}>
              Điểm của bạn: <b>{score ?? '-'}</b>
              {maxPoints > 0 && Math.abs(maxPoints - 10) > 1e-9 && <span style={{ fontSize: 15 }}> / {maxPoints}</span>}
              {essayExam && essayWaiting && <span style={{ fontSize: 14, color: 'var(--warn)' }}> (điểm tạm)</span>}
            </p>
            {essayExam && (
              <p style={{ fontSize: 13.5 }}>
                Phần I–III (trắc nghiệm): <b>{attempt.objective_score ?? '-'}</b> · Phần IV (tự luận):{' '}
                <b>{attempt.essay_score ?? 0}</b>
                <br />
                <span style={{ color: 'var(--muted)' }}>
                  Điểm Phần IV do AI chấm, giáo viên có thể điều chỉnh — tổng điểm sẽ tự cập nhật.
                </span>
              </p>
            )}
          </>
        )}
        {gradingNote && <div className="explanation">{gradingNote}</div>}
        {(attempt?.status === 'submitted' || serverSubmitted) && (
          <div className="no-print" style={{ marginTop: 10 }}>
            <ExamFileButtons
              title={examTitle}
              sourceUrl={files.source}
              solutionUrl={files.solution}
              error={filesErr}
              fallback={
                !files.source && questions.length > 0
                  ? {
                      label: genBusy || '🧾 Tạo bản PDF đề từ web (không đáp án)',
                      busy: !!genBusy,
                      onClick: async () => {
                        // Đề cũ chưa có file: dựng PDF ngay trên máy học sinh từ câu hỏi đã hiển thị
                        setGenBusy('⏳ Đang tạo PDF...')
                        try {
                          const blob = await generateExamPdf(examTitle, questions, {
                            onProgress: (m) => setGenBusy('⏳ ' + m),
                          })
                          const url = URL.createObjectURL(blob)
                          await downloadPdfFromUrl(url, examTitle)
                          setTimeout(() => URL.revokeObjectURL(url), 10000)
                        } catch (e) {
                          alert('Không tạo được PDF: ' + (e as Error).message)
                        } finally {
                          setGenBusy(null)
                        }
                      },
                    }
                  : undefined
              }
            />
          </div>
        )}
        <div className="no-print" style={{ marginTop: 8 }}>
          <button className="btn secondary" onClick={() => window.print()}>
            🖨️ In trang kết quả
          </button>
        </div>
      </div>

      {essayExam
        ? groupByPart(questions).map((g) => (
            <div key={g.part}>
              <h3 style={{ margin: '18px 0 8px' }}>{PART_TITLES[g.part]}</h3>
              {g.items.map(({ q, no }) => (q.part === 'essay' ? renderEssay(q, `Câu ${no}`) : renderObjective(q, `Câu ${no}`)))}
            </div>
          ))
        : questions.map((q, idx) => renderObjective(q, `Câu ${idx + 1}`))}
    </div>
  )
}
