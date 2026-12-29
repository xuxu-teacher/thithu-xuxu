import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { EssayAnswerView, Question, ScoringMethod, StudentAnswer, MCQOption, TrueFalseOption } from '../types'
import { normalizeMcqKey, scoreQuestion } from '../utils/scoring'
import { downloadPdfFromUrl } from '../utils/fileDownload'
import PageHeader from '../components/PageHeader'
import ExamFileButtons from '../components/ExamFileButtons'
import MathRenderer from '../components/MathRenderer'
import SimilarPracticeWidget from '../components/SimilarPracticeWidget'
import EssayFeedbackView, { EssayImages } from '../components/EssayFeedbackView'
import { PART_TITLES, groupByPart, hasEssay as examHasEssay, round2 } from '../utils/examParts'
import { essayEffectiveScore, gradePending, listEssays } from '../utils/essayApi'
import { AttemptView, fetchAttempt, fetchExamContent, fetchExamResult, fetchReviewQuestions } from '../utils/examSession'
import { retryMessage, sleep } from '../utils/net'

const MAX_POLLS = 12
const GRADE_ROUNDS = 2

/** Hỏi lại kết quả AI: 8s, 12s, 18s... tối đa 30s, lệch ngẫu nhiên để cả lớp không hỏi cùng lúc. */
const pollDelay = (n: number) => Math.min(30_000, 8000 * 1.5 ** n) * (0.8 + Math.random() * 0.4)

export default function StudentResult() {
  const { examId } = useParams()
  const { student } = useAuth()
  const [questions, setQuestions] = useState<Question[]>([])
  const [attempt, setAttempt] = useState<AttemptView | null>(null)
  const [scoringMethod, setScoringMethod] = useState<ScoringMethod>('ministry_partial')
  const [essays, setEssays] = useState<EssayAnswerView[]>([])
  const [gradingNote, setGradingNote] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadNote, setLoadNote] = useState<string | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [review, setReview] = useState<'none' | 'loading' | 'ok' | 'error'>('none') // phần xem lại từng câu
  const [reloadKey, setReloadKey] = useState(0)
  // File đính kèm: máy chủ chỉ trả URL khi học sinh ĐÃ nộp bài (RPC get_exam_files)
  const [files, setFiles] = useState<{ source: string | null; solution: string | null }>({ source: null, solution: null })
  const [serverSubmitted, setServerSubmitted] = useState(false)
  const [filesErr, setFilesErr] = useState<string | null>(null)
  const [solutionsOpen, setSolutionsOpen] = useState(true) // false: chưa tới lúc xem đáp án -> chỉ báo đã nộp
  const [solutionsOpenAt, setSolutionsOpenAt] = useState<string | null>(null)
  const [shuffled, setShuffled] = useState(false)
  const [examTitle, setExamTitle] = useState('')
  const [genBusy, setGenBusy] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const sid = student!.id

    async function loadEssays(): Promise<EssayAnswerView[]> {
      try {
        const list = await listEssays(examId!, sid)
        if (!cancelled) setEssays(list)
        return list
      } catch (e) {
        if (!cancelled) setGradingNote('Không tải được kết quả tự luận: ' + (e as Error).message)
        return []
      }
    }

    async function refreshScore() {
      const a = await fetchAttempt(examId!, sid)
      if (a && !cancelled) setAttempt(a)
    }

    /** Nhờ AI chấm các câu còn chờ/lỗi. Giãn ngẫu nhiên vì cả lớp thường nộp cùng lúc, AI miễn phí có hạn mức mỗi phút. */
    async function gradeEssays(first: EssayAnswerView[]) {
      let list = first
      for (let round = 0; round < GRADE_ROUNDS; round++) {
        const todo = list.filter((e) => e.status === 'pending' || e.status === 'error')
        if (todo.length === 0) return
        setGradingNote(`🤖 AI đang chấm ${todo.length} câu tự luận... (có thể mất 1–2 phút, đừng đóng trang)`)
        await sleep(round === 0 ? Math.random() * 15_000 : 30_000 + Math.random() * 30_000)
        if (cancelled) return
        const r = await gradePending(
          todo.map((e) => ({ examId: examId!, studentId: sid, questionId: e.question_id })),
          { concurrency: 1 },
        )
        if (cancelled) return
        list = await loadEssays()
        await refreshScore()
        if (cancelled) return
        if (r.failed === 0) return setGradingNote(null)
        setGradingNote(
          `AI chưa chấm xong ${r.failed} câu (có thể đang quá tải). Hệ thống sẽ chấm lại — bạn quay lại trang này sau ít phút, hoặc giáo viên sẽ chấm.`,
        )
      }
    }

    /** Có câu đang được chấm ở nơi khác (VD mở 2 tab) -> chờ kết quả, thưa dần. */
    async function pollEssays(first: EssayAnswerView[]) {
      let list = first
      const waiting = () => list.some((e) => e.status === 'grading')
      if (!waiting()) return
      for (let n = 0; n < MAX_POLLS && waiting(); n++) {
        await sleep(pollDelay(n))
        if (cancelled) return
        list = await loadEssays()
      }
      await refreshScore()
    }

    async function load() {
      setLoading(true)
      setLoadErr(null)
      setReview('none')
      const { result, error } = await fetchExamResult(examId!, sid, (i) => !cancelled && setLoadNote(retryMessage(i)))
      if (cancelled) return
      setLoading(false)
      if (!result) return setLoadErr(error?.message || 'Không tải được kết quả.')

      // Hiện điểm ngay; đề + lời giải (nặng hơn) tải sau.
      setAttempt(result.attempt)
      setScoringMethod(result.scoringMethod)
      setExamTitle(result.title)
      setServerSubmitted(result.submitted)
      setFiles(result.files)
      setSolutionsOpen(result.solutionsOpen)
      setSolutionsOpenAt(result.solutionsOpenAt)
      setShuffled(result.shuffled)
      setFilesErr(result.filesError ? 'Chưa lấy được file đính kèm (' + result.filesError + ').' : null)
      if (result.attempt?.status !== 'submitted') return

      setReview('loading')
      const r = result.solutionsOpen
        ? await fetchReviewQuestions(examId!, sid, result.version)
        : await fetchExamContent(examId!, sid, result.version)
      if (cancelled) return
      if (r.error) return setReview('error')
      setQuestions(r.questions)
      setReview('ok')

      if (!examHasEssay(r.questions)) return
      const list = await loadEssays()
      if (cancelled) return
      await gradeEssays(list)
      if (cancelled) return
      await pollEssays(await loadEssays())
    }
    load()
    return () => {
      cancelled = true
    }
  }, [examId, student, reloadKey])

  if (loading) return <div className="container">{loadNote || 'Đang tải...'}</div>
  if (loadErr)
    return (
      <div className="container">
        <div className="card">
          <p style={{ color: 'var(--danger)' }}>{loadErr}</p>
          <button className="btn" onClick={() => setReloadKey((k) => k + 1)}>
            Thử lại
          </button>
        </div>
      </div>
    )

  const answers = (attempt?.answers as Record<string, StudentAnswer>) || {}
  const essayExam = examHasEssay(questions)
  const maxPoints = round2(questions.reduce((a, q) => a + Number(q.points), 0))
  const score = attempt?.score ?? null
  const essayByQ = new Map(essays.map((e) => [e.question_id, e]))
  const essayWaiting = essays.some((e) => e.status !== 'graded')

  // Thống kê Phần I–III: đúng / đúng một phần (câu đúng-sai) / sai / bỏ qua
  const tally = { right: 0, partial: 0, wrong: 0, blank: 0 }
  for (const q of questions) {
    if (q.part === 'essay') continue
    const a = answers[q.id]
    const empty = a && typeof a === 'object' ? Object.keys(a).length === 0 : !String(a ?? '').trim()
    const got = scoreQuestion(q, a, scoringMethod)
    if (empty) tally.blank++
    else if (got >= q.points - 1e-9) tally.right++
    else if (got <= 1e-9) tally.wrong++
    else tally.partial++
  }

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
                  background: opt.key === keyMcq ? 'var(--success-light)' : opt.key === ansMcq ? 'var(--danger-light)' : undefined,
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
                    Bạn chọn: <b>{studentChoice === undefined ? '(bỏ trống)' : studentChoice ? 'Đúng' : 'Sai'}</b>
                    {' '}
                    · Đáp án: <b>{correctChoice ? 'Đúng' : 'Sai'}</b>{' '}
                    <span className={`badge ${isRight ? 'correct' : 'wrong'}`}>{isRight ? '✓' : '✗'}</span>
                  </span>
                </div>
              )
            })}
          </div>
        )}

        {q.part === 'short_answer' && (
          <p>
            Bạn trả lời: <b>{(ans as string) || '(bỏ trống)'}</b>
            {' '}
            · Đáp án đúng: <b>{q.correct_answer}</b>
          </p>
        )}

        {q.explanation_html && (
          <div className="explanation">
            <b>Lời giải chi tiết:</b>
            <MathRenderer html={q.explanation_html} />
          </div>
        )}

        <SimilarPracticeWidget original={q} examId={examId!} studentId={student!.id} highlight={!isFullMark} />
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
        <SimilarPracticeWidget original={q} examId={examId!} studentId={student!.id} highlight={got !== null && got < q.points - 1e-9} />
      </div>
    )
  }

  // Chưa tới giờ mở đáp án: chỉ xác nhận đã nộp (máy chủ cũng không gửi điểm, đáp án, lời giải).
  if (attempt?.status === 'submitted' && !solutionsOpen)
    return (
      <div className="container">
        <div className="card" style={{ textAlign: 'center', padding: '36px 24px' }}>
          <div style={{ fontSize: 40 }} aria-hidden="true">✅</div>
          <h2>Em đã nộp bài thành công</h2>
          {examTitle && <p>{examTitle}</p>}
          <p>
            Điểm, đáp án và lời giải mở
            {solutionsOpenAt ? <> lúc <b>{new Date(solutionsOpenAt).toLocaleString('vi-VN')}</b></> : ' sau khi đóng cổng thi'}. Em
            quay lại trang này sau giờ đó nhé.
          </p>
          {gradingNote && <p style={{ fontSize: 13.5 }}>{gradingNote}</p>}
          <Link to="/student/dashboard" className="btn">Về trang chủ</Link>
        </div>
      </div>
    )

  return (
    <div className="container">
      <PageHeader back={[{ to: '/student/dashboard', label: 'Bài thi' }]} title={examTitle ? `Kết quả: ${examTitle}` : 'Kết quả bài thi'} />

      {attempt?.status === 'submitted' && (
        <section className="score-hero" aria-label="Điểm bài thi">
          <div>
            <p>Điểm của em{essayExam && essayWaiting ? ' (điểm tạm)' : ''}</p>
            <div className="score-number">
              {score ?? '-'}
              {maxPoints > 0 && <small>/{maxPoints}</small>}
            </div>
          </div>
          {review === 'ok' && (
            <dl>
              <div><dt>Câu đúng</dt><dd>{tally.right}</dd></div>
              {tally.partial > 0 && <div><dt>Đúng một phần</dt><dd>{tally.partial}</dd></div>}
              <div><dt>Câu sai</dt><dd>{tally.wrong}</dd></div>
              <div><dt>Bỏ qua</dt><dd>{tally.blank}</dd></div>
            </dl>
          )}
          {essayExam && (
            <p className="score-note">
              Phần I–III (trắc nghiệm): <b>{attempt.objective_score ?? '-'}</b>. Phần IV (tự luận): <b>{attempt.essay_score ?? 0}</b>.
              Phần IV do AI chấm, giáo viên có thể điều chỉnh và tổng điểm sẽ tự cập nhật.
            </p>
          )}
        </section>
      )}

      <div className="card">
        {attempt?.status !== 'submitted' && <p>Em chưa nộp bài thi này.</p>}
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
                          const { generateExamPdf } = await import('../utils/examPdf')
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

      {review === 'ok' && shuffled && (
        <p style={{ fontSize: 13 }}>Câu hỏi và phương án dưới đây xếp theo đề gốc của cô, khác thứ tự lúc em làm bài.</p>
      )}
      {review === 'loading' && <div className="card">Đang tải bài làm và lời giải chi tiết...</div>}
      {review === 'error' && (
        <div className="card">
          <p>Chưa tải được phần xem lại bài làm và lời giải (điểm ở trên vẫn đúng).</p>
          <button className="btn" onClick={() => setReloadKey((k) => k + 1)}>
            Thử lại
          </button>
        </div>
      )}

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
