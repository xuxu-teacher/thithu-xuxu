import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient'
import { EssayAnswerView, Exam } from '../types'
import MathRenderer from '../components/MathRenderer'
import EssayFeedbackView, { EssayImages } from '../components/EssayFeedbackView'
import { gradeEssay, gradePending, listEssays } from '../utils/essayApi'

// ============================================================
// CHẤM TỰ LUẬN (PHẦN IV) — giáo viên xem ảnh bài làm, kết quả AI chấm, sửa điểm
// ============================================================

interface EssayQ {
  id: string
  order_index: number
  content_html: string
  explanation_html: string | null
  points: number
}
interface StudentRow {
  id: string
  full_name: string
  student_code: string
}
interface AttemptRow {
  student_id: string
  status: string
  score: number | null
  objective_score: number | null
  essay_score: number | null
}

type Filter = 'all' | 'review' | 'pending'

export default function TeacherEssayGrading() {
  const { examId } = useParams()
  const [exam, setExam] = useState<Exam | null>(null)
  const [questions, setQuestions] = useState<EssayQ[]>([])
  const [students, setStudents] = useState<StudentRow[]>([])
  const [attempts, setAttempts] = useState<Map<string, AttemptRow>>(new Map())
  const [essays, setEssays] = useState<EssayAnswerView[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [busy, setBusy] = useState<string | null>(null) // id bài đang thao tác, hoặc 'batch'
  const [batchNote, setBatchNote] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, { score: string; comment: string }>>({})

  async function load() {
    setError(null)
    try {
      const { data: e, error: eErr } = await supabase.from('exams').select('*').eq('id', examId).single()
      if (eErr || !e) throw new Error('Không tìm thấy đề thi.')
      setExam(e as Exam)
      const [{ data: qs }, { data: st }, { data: at }, list] = await Promise.all([
        supabase
          .from('questions')
          .select('id, order_index, content_html, explanation_html, points')
          .eq('exam_id', examId)
          .eq('part', 'essay')
          .order('order_index'),
        supabase.from('students').select('id, full_name, student_code').eq('class_id', (e as Exam).class_id).order('student_code'),
        supabase
          .from('attempts')
          .select('student_id, status, score, objective_score, essay_score')
          .eq('exam_id', examId),
        listEssays(examId!),
      ])
      setQuestions(((qs as EssayQ[]) || []).map((q) => ({ ...q, points: Number(q.points) })))
      setStudents((st as StudentRow[]) || [])
      setAttempts(new Map(((at as AttemptRow[]) || []).map((a) => [a.student_id, a])))
      setEssays(list)
      const d: Record<string, { score: string; comment: string }> = {}
      for (const es of list) d[es.id] = { score: es.teacher_score?.toString() ?? '', comment: es.teacher_comment ?? '' }
      setDrafts(d)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examId])

  const essayMap = useMemo(() => {
    const m = new Map<string, EssayAnswerView>()
    for (const e of essays) m.set(`${e.student_id}|${e.question_id}`, e)
    return m
  }, [essays])

  const submittedStudents = students.filter((s) => attempts.get(s.id)?.status === 'submitted')
  const pendingItems = essays.filter((e) => e.status === 'pending' || e.status === 'error')
  const reviewCount = essays.filter((e) => e.needs_review && e.teacher_score === null).length

  const visibleStudents = submittedStudents.filter((s) => {
    const mine = questions.map((q) => essayMap.get(`${s.id}|${q.id}`)).filter(Boolean) as EssayAnswerView[]
    if (filter === 'review') return mine.some((e) => e.needs_review && e.teacher_score === null)
    if (filter === 'pending') return mine.some((e) => e.status === 'pending' || e.status === 'error' || e.status === 'grading')
    return true
  })

  async function saveTeacherScore(es: EssayAnswerView, max: number) {
    const d = drafts[es.id] || { score: '', comment: '' }
    const raw = d.score.trim().replace(',', '.')
    let score: number | null = null
    if (raw !== '') {
      score = Number(raw)
      if (!Number.isFinite(score) || score < 0 || score > max) {
        alert(`Điểm phải từ 0 đến ${max}.`)
        return
      }
      score = Math.round(score * 100) / 100
    }
    setBusy(es.id)
    const { error: upErr } = await supabase
      .from('essay_answers')
      .update({
        teacher_score: score,
        teacher_comment: d.comment.trim() || null,
        needs_review: score === null ? es.needs_review : false,
        updated_at: new Date().toISOString(),
      })
      .eq('id', es.id)
    if (upErr) {
      setBusy(null)
      alert('Lỗi khi lưu: ' + upErr.message)
      return
    }
    const { error: rErr } = await supabase.rpc('recalc_attempt_total', { p_exam_id: examId, p_student_id: es.student_id })
    setBusy(null)
    if (rErr) alert('Đã lưu điểm câu nhưng chưa cập nhật được tổng điểm: ' + rErr.message)
    await load()
  }

  async function regrade(es: EssayAnswerView) {
    if (es.teacher_score !== null && !window.confirm('AI chấm lại sẽ XÓA điểm cô đã sửa cho bài này. Tiếp tục?')) return
    setBusy(es.id)
    try {
      const r = await gradeEssay(examId!, es.student_id, es.question_id, true)
      if (r.status === 'error') alert('AI chưa chấm được: ' + (r.error || ''))
    } catch (err) {
      alert((err as Error).message)
    }
    setBusy(null)
    await load()
  }

  async function gradeAllPending() {
    if (pendingItems.length === 0) return
    setBusy('batch')
    setBatchNote(`Đang chấm 0/${pendingItems.length} bài...`)
    let done = 0
    const r = await gradePending(
      pendingItems.map((e) => ({ examId: examId!, studentId: e.student_id, questionId: e.question_id })),
      {
        concurrency: 1,
        onDone: () => {
          done++
          setBatchNote(`Đang chấm ${done}/${pendingItems.length} bài...`)
        },
      },
    )
    setBatchNote(
      `Xong: chấm được ${r.ok} bài` +
        (r.failed ? `, ${r.failed} bài chưa chấm được (AI miễn phí có thể đang hết lượt — thử lại sau ít phút).` : '.'),
    )
    setBusy(null)
    await load()
  }

  if (loading) return <div className="container">Đang tải...</div>
  if (error)
    return (
      <div className="container">
        <div className="card">
          <p style={{ color: 'var(--danger)' }}>{error}</p>
          <Link to={`/teacher/exams/${examId}/results`} className="btn secondary">← Về trang kết quả</Link>
        </div>
      </div>
    )
  if (!exam) return null

  return (
    <div className="container">
      <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
        <Link to={`/teacher/exams/${examId}/results`} className="btn secondary">← Về trang kết quả</Link>
      </div>

      <div className="card">
        <h2>✍️ Chấm tự luận — {exam.title}</h2>
        {questions.length === 0 ? (
          <p>Đề này không có câu tự luận (Phần IV).</p>
        ) : (
          <>
            <p style={{ fontSize: 13 }}>
              AI đã chấm Phần IV ngay khi học sinh nộp bài và cộng vào tổng điểm. Cô xem ảnh bài làm, nhận xét của AI;
              nhập <b>"Điểm GV"</b> để thay điểm AI (để trống = dùng điểm AI). Tổng điểm của học sinh tự cập nhật.
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <span className="badge">Đã nộp: {submittedStudents.length}/{students.length}</span>
              <span className={`badge ${reviewCount ? 'warn' : ''}`}>AI không chắc chắn: {reviewCount}</span>
              <span className={`badge ${pendingItems.length ? 'wrong' : ''}`}>Chờ chấm / lỗi: {pendingItems.length}</span>
              {pendingItems.length > 0 && (
                <button className="btn accent" onClick={gradeAllPending} disabled={busy !== null}>
                  🤖 Chấm {pendingItems.length} bài đang chờ/lỗi
                </button>
              )}
            </div>
            {batchNote && <p style={{ fontSize: 13, marginTop: 8 }}>{batchNote}</p>}
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              {(
                [
                  ['all', 'Tất cả'],
                  ['review', 'Cần xem lại'],
                  ['pending', 'Chờ chấm / lỗi'],
                ] as [Filter, string][]
              ).map(([v, label]) => (
                <button key={v} className={`btn ${filter === v ? '' : 'secondary'}`} onClick={() => setFilter(v)}>
                  {label}
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {questions.length > 0 && (
        <details className="card">
          <summary style={{ cursor: 'pointer', fontWeight: 700 }}>Xem đề và hướng dẫn chấm Phần IV</summary>
          {questions.map((q, i) => (
            <div className="question-block" key={q.id}>
              <b>Câu {i + 1}</b> <span className="badge">{q.points} điểm</span>
              <MathRenderer html={q.content_html} block />
              {q.explanation_html && (
                <div className="explanation">
                  <b>Hướng dẫn chấm:</b>
                  <MathRenderer html={q.explanation_html} />
                </div>
              )}
            </div>
          ))}
        </details>
      )}

      {questions.length > 0 && visibleStudents.length === 0 && (
        <div className="card">
          <p>Không có bài nào trong mục này.</p>
        </div>
      )}

      {questions.length > 0 &&
        visibleStudents.map((s) => {
          const at = attempts.get(s.id)
          return (
            <div className="card" key={s.id}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <h3 style={{ margin: 0 }}>
                  {s.student_code} — {s.full_name}
                </h3>
                <span className="badge correct">
                  Tổng: {at?.score ?? '-'} (TN: {at?.objective_score ?? '-'} · TL: {at?.essay_score ?? 0})
                </span>
              </div>
              {questions.map((q, i) => {
                const es = essayMap.get(`${s.id}|${q.id}`)
                if (!es)
                  return (
                    <div className="question-block" key={q.id}>
                      <b>Câu {i + 1}</b>: chưa có dữ liệu bài làm.
                    </div>
                  )
                const d = drafts[es.id] || { score: '', comment: '' }
                return (
                  <div className="question-block" key={q.id}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                      <b>
                        Câu {i + 1} <span className="badge">{q.points} điểm</span>
                      </b>
                      {es.needs_review && es.teacher_score === null && (
                        <span className="badge warn">⚠ AI không chắc chắn — nên xem lại</span>
                      )}
                    </div>
                    <EssayImages essay={es} />
                    <EssayFeedbackView essay={es} maxPoints={q.points} />
                    {es.ai_feedback?.transcript && (
                      <details style={{ fontSize: 13 }}>
                        <summary style={{ cursor: 'pointer' }}>AI đọc được từ ảnh</summary>
                        <MathRenderer html={es.ai_feedback.transcript} block />
                      </details>
                    )}
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 8 }}>
                      <div style={{ width: 110 }}>
                        <label>Điểm GV (/{q.points})</label>
                        <input
                          inputMode="decimal"
                          value={d.score}
                          placeholder="dùng điểm AI"
                          style={{ marginBottom: 0 }}
                          onChange={(e) => setDrafts((p) => ({ ...p, [es.id]: { ...d, score: e.target.value } }))}
                        />
                      </div>
                      <div style={{ flex: 1, minWidth: 200 }}>
                        <label>Nhận xét của GV (tùy chọn)</label>
                        <input
                          value={d.comment}
                          style={{ marginBottom: 0 }}
                          onChange={(e) => setDrafts((p) => ({ ...p, [es.id]: { ...d, comment: e.target.value } }))}
                        />
                      </div>
                      <button className="btn" disabled={busy !== null} onClick={() => saveTeacherScore(es, q.points)}>
                        {busy === es.id ? 'Đang lưu...' : 'Lưu'}
                      </button>
                      <button className="btn secondary" disabled={busy !== null} onClick={() => regrade(es)}>
                        🤖 AI chấm lại
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )
        })}
    </div>
  )
}
