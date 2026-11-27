import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient'
import { useAuth } from '../context/AuthContext'
import { Question, StudentAnswer, TrueFalseOption, MCQOption, EssayImage } from '../types'
import MathRenderer from '../components/MathRenderer'
import { PART_TITLES, groupByPart } from '../utils/examParts'
import { MAX_ESSAY_IMAGES, compressImage, listEssays, removeEssayImage, uploadEssayImage } from '../utils/essayApi'

interface AttemptInfo {
  answers: Record<string, StudentAnswer> | null
  objective_locked_at: string | null
  main_deadline: string | null
  final_deadline: string | null
  server_now: string
  has_essay: boolean
}

type Phase = 'main' | 'grace'

const AUTOSAVE_DELAY_MS = 1500
const PICKING_GRACE_MS = 120_000 // mở camera/thư viện ảnh để tải bài tự luận không tính là "rời tab"

export default function StudentExamTake() {
  const { examId } = useParams()
  const { student } = useAuth()
  const navigate = useNavigate()

  const [questions, setQuestions] = useState<Question[]>([])
  const [answers, setAnswers] = useState<Record<string, StudentAnswer>>({})
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [tabSwitchCount, setTabSwitchCount] = useState(0)
  const [hasEssay, setHasEssay] = useState(false)
  const [phase, setPhase] = useState<Phase>('main')
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null)
  const [essayImages, setEssayImages] = useState<Record<string, EssayImage[]>>({})
  const [uploading, setUploading] = useState<Record<string, string>>({}) // question_id -> thông báo tiến trình
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [submitting, setSubmitting] = useState(false)

  const submittedRef = useRef(false)
  const tabSwitchRef = useRef(0)
  const answersRef = useRef<Record<string, StudentAnswer>>({})
  const dirtyRef = useRef(false)
  const lockedRef = useRef(false)
  const offsetRef = useRef(0) // giờ máy chủ - giờ máy học sinh
  const mainDeadlineRef = useRef<number>(0)
  const finalDeadlineRef = useRef<number>(0)
  const pickingUntilRef = useRef(0)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hasEssayRef = useRef(false)
  const nextAutoTryRef = useRef(0) // tự nộp lỗi mạng -> thử lại sau vài giây, không báo lỗi dồn dập

  const serverNow = () => Date.now() + offsetRef.current

  // ---------- KHỞI TẠO ----------
  useEffect(() => {
    async function init() {
      const { data: startErr, error: rpcErr } = await supabase.rpc('start_attempt', {
        p_exam_id: examId,
        p_student_id: student!.id,
      })
      if (rpcErr || startErr) {
        setError(startErr || rpcErr?.message || 'Không vào được bài thi.')
        setLoading(false)
        return
      }

      const [{ data: qs, error: qErr }, { data: attempt, error: aErr }] = await Promise.all([
        supabase.rpc('get_exam_questions', { p_exam_id: examId, p_student_id: student!.id }),
        supabase.rpc('get_my_attempt', { p_exam_id: examId, p_student_id: student!.id }).single(),
      ])
      const info = attempt as AttemptInfo | null
      if (qErr || aErr || !info || !info.main_deadline) {
        setError('Không tải được đề thi. Hãy tải lại trang. ' + (qErr?.message || aErr?.message || ''))
        setLoading(false)
        return
      }

      offsetRef.current = new Date(info.server_now).getTime() - Date.now()
      mainDeadlineRef.current = new Date(info.main_deadline).getTime()
      finalDeadlineRef.current = new Date(info.final_deadline || info.main_deadline).getTime()
      lockedRef.current = !!info.objective_locked_at

      const restored = (info.answers as Record<string, StudentAnswer>) || {}
      answersRef.current = restored
      setAnswers(restored)
      setQuestions((qs as Question[]) || [])
      hasEssayRef.current = !!info.has_essay // cập nhật ngay, không chờ render (tick() chạy liền sau)
      setHasEssay(!!info.has_essay)

      if (info.has_essay) {
        try {
          const list = await listEssays(examId!, student!.id)
          const map: Record<string, EssayImage[]> = {}
          for (const e of list) map[e.question_id] = e.images
          setEssayImages(map)
        } catch (e) {
          // Không chặn làm bài; ảnh đã tải vẫn còn trên máy chủ
          console.warn('Không tải được danh sách ảnh tự luận', e)
        }
      }
      setLoading(false)
      tick()
    }
    init()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examId])

  // ---------- LƯU TẠM ĐÁP ÁN (chống mất bài khi mở camera làm trang tải lại) ----------
  async function flushSave() {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    if (!dirtyRef.current || lockedRef.current || submittedRef.current) return
    dirtyRef.current = false
    setSaveState('saving')
    const { data, error: err } = await supabase.rpc('save_attempt_progress', {
      p_exam_id: examId,
      p_student_id: student!.id,
      p_answers: answersRef.current,
    })
    if (err) {
      // lỗi mạng -> giữ cờ "chưa lưu" và thử lại sau 5 giây
      dirtyRef.current = true
      setSaveState('error')
      saveTimerRef.current = setTimeout(flushSave, 5000)
    } else if (data === false) {
      setSaveState('idle') // máy chủ từ chối (đã hết giờ/đã khóa) — không thử lại
    } else setSaveState('saved')
  }

  function setAnswer(qid: string, value: StudentAnswer) {
    if (lockedRef.current || submittedRef.current) return
    const next = { ...answersRef.current, [qid]: value }
    answersRef.current = next
    setAnswers(next)
    dirtyRef.current = true
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(flushSave, AUTOSAVE_DELAY_MS)
  }

  // ---------- GIÁM SÁT RỜI TAB ----------
  useEffect(() => {
    function handleVisibilityChange() {
      if (document.hidden) {
        flushSave() // lưu ngay khi rời màn hình (mở camera, chuyển app...)
        if (submittedRef.current || lockedRef.current) return
        if (Date.now() < pickingUntilRef.current) return // đang chụp/chọn ảnh bài tự luận
        tabSwitchRef.current += 1
        setTabSwitchCount(tabSwitchRef.current)
        supabase.rpc('report_tab_switch', {
          p_exam_id: examId,
          p_student_id: student!.id,
          p_count: tabSwitchRef.current,
        })
      } else if (pickingUntilRef.current) {
        setTimeout(() => {
          pickingUntilRef.current = 0
        }, 1500)
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('pagehide', flushSave)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('pagehide', flushSave)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examId])

  // ---------- ĐỒNG HỒ ----------
  const tickRef = useRef<() => void>(() => undefined)
  function tick() {
    tickRef.current()
  }
  tickRef.current = () => {
    if (submittedRef.current || !mainDeadlineRef.current) return
    const now = serverNow()
    if (!lockedRef.current && now < mainDeadlineRef.current) {
      setPhase('main')
      setSecondsLeft(Math.max(0, Math.ceil((mainDeadlineRef.current - now) / 1000)))
      return
    }
    // Hết giờ làm bài
    if (hasEssayRef.current && now < finalDeadlineRef.current) {
      if (!lockedRef.current) lockObjective()
      setPhase('grace')
      setSecondsLeft(Math.max(0, Math.ceil((finalDeadlineRef.current - now) / 1000)))
      return
    }
    setSecondsLeft(0)
    if (Date.now() >= nextAutoTryRef.current) handleSubmit(true)
  }

  useEffect(() => {
    if (loading || error) return
    const t = setInterval(() => tickRef.current(), 1000)
    return () => clearInterval(t)
  }, [loading, error])

  async function lockObjective() {
    lockedRef.current = true
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    await supabase.rpc('lock_objective_answers', {
      p_exam_id: examId,
      p_student_id: student!.id,
      p_answers: answersRef.current,
      p_tab_switch_count: tabSwitchRef.current,
    })
  }

  // ---------- TẢI ẢNH BÀI TỰ LUẬN ----------
  async function handleFiles(qid: string, files: FileList | null) {
    if (!files || files.length === 0 || submittedRef.current) return
    const current = essayImages[qid] || []
    const slots = MAX_ESSAY_IMAGES - current.length
    if (slots <= 0) {
      alert(`Mỗi câu tối đa ${MAX_ESSAY_IMAGES} ảnh. Xóa bớt ảnh cũ trước khi thêm.`)
      return
    }
    const list = Array.from(files).slice(0, slots)
    if (files.length > slots) alert(`Chỉ thêm được ${slots} ảnh nữa cho câu này (tối đa ${MAX_ESSAY_IMAGES} ảnh).`)

    for (let i = 0; i < list.length; i++) {
      setUploading((p) => ({ ...p, [qid]: `Đang xử lý ảnh ${i + 1}/${list.length}...` }))
      try {
        const dataUrl = await compressImage(list[i])
        setUploading((p) => ({ ...p, [qid]: `Đang tải ảnh ${i + 1}/${list.length} lên...` }))
        const r = await uploadEssayImage(examId!, student!.id, qid, dataUrl)
        setEssayImages((p) => ({ ...p, [qid]: [...(p[qid] || []), { path: r.path, url: r.url || dataUrl }] }))
      } catch (e) {
        alert(`Ảnh ${i + 1}: ${(e as Error).message}`)
      }
    }
    setUploading((p) => {
      const n = { ...p }
      delete n[qid]
      return n
    })
  }

  async function handleRemove(qid: string, img: EssayImage) {
    if (!window.confirm('Xóa ảnh này?')) return
    try {
      await removeEssayImage(examId!, student!.id, qid, img.path)
      setEssayImages((p) => ({ ...p, [qid]: (p[qid] || []).filter((x) => x.path !== img.path) }))
    } catch (e) {
      alert((e as Error).message)
    }
  }

  // ---------- NỘP BÀI ----------
  async function handleSubmit(auto = false) {
    if (submittedRef.current) return
    if (!auto) {
      if (Object.keys(uploading).length > 0) {
        alert('Đang tải ảnh lên, vui lòng đợi tải xong rồi nộp bài.')
        return
      }
      const essayQs = questions.filter((q) => q.part === 'essay')
      const missing = essayQs.filter((q) => !(essayImages[q.id] || []).length).length
      const msg =
        (missing > 0 ? `Còn ${missing} câu tự luận CHƯA tải ảnh bài làm (sẽ bị 0 điểm).\n` : '') +
        'Bạn chắc chắn muốn nộp bài? Sau khi nộp không sửa được nữa.'
      if (!window.confirm(msg)) return
    }
    submittedRef.current = true
    setSubmitting(true)
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    // QUAN TRỌNG: điểm Phần I–III được tính TẠI SERVER (hàm submit_attempt) bằng đáp án thật;
    // Phần IV do AI chấm sau khi nộp (trang kết quả) rồi tự cộng vào tổng điểm.
    const { error: submitErr } = await supabase.rpc('submit_attempt', {
      p_exam_id: examId,
      p_student_id: student!.id,
      p_answers: answersRef.current,
      p_tab_switch_count: tabSwitchRef.current,
    })
    if (submitErr) {
      submittedRef.current = false
      setSubmitting(false)
      if (auto) {
        nextAutoTryRef.current = Date.now() + 5000
        setSaveState('error')
        return
      }
      alert(
        'Nộp bài thất bại: ' +
          submitErr.message +
          '\nVui lòng bấm "Nộp bài" lại (đáp án đã được lưu tạm). Nếu vẫn lỗi, báo ngay cho giáo viên.',
      )
      return
    }
    navigate(`/student/exams/${examId}/result`)
  }

  if (loading) return <div className="container">Đang tải đề thi...</div>
  if (error)
    return (
      <div className="container">
        <div className="card">
          <p style={{ color: 'var(--danger)' }}>{error}</p>
        </div>
      </div>
    )

  const s = secondsLeft || 0
  const hh = Math.floor(s / 3600)
  const mm = Math.floor((s % 3600) / 60)
  const ss = s % 60
  const clock = `${hh > 0 ? hh + ':' : ''}${mm.toString().padStart(2, '0')}:${ss.toString().padStart(2, '0')}`
  const isUrgent = phase === 'grace' ? s < 120 : s < 300
  const locked = phase === 'grace'

  function renderObjective(q: Question, label: string) {
    return (
      <div className="question-block" key={q.id}>
        <b>{label}</b> <span className="badge">{q.points} điểm</span>
        <MathRenderer html={q.content_html} />

        {q.part === 'mcq' && (
          <div>
            {((q.options as MCQOption[]) || []).map((opt) => (
              <label key={opt.key} className="tf-row" style={{ cursor: locked ? 'default' : 'pointer' }}>
                <input
                  type="radio"
                  style={{ width: 'auto', marginBottom: 0 }}
                  name={q.id}
                  disabled={locked}
                  checked={answers[q.id] === opt.key}
                  onChange={() => setAnswer(q.id, opt.key)}
                />
                <b>{opt.key}.</b> <MathRenderer html={opt.html} />
              </label>
            ))}
          </div>
        )}

        {q.part === 'true_false' && (
          <div>
            {((q.options as TrueFalseOption[]) || []).map((opt) => {
              const current = (answers[q.id] as Record<string, boolean>) || {}
              return (
                <div className="tf-row" key={opt.key}>
                  <b>{opt.key})</b>
                  <MathRenderer html={opt.html} className="" />
                  <span style={{ marginLeft: 'auto', display: 'flex', gap: 12 }}>
                    <label style={{ margin: 0 }}>
                      <input
                        type="radio"
                        style={{ width: 'auto' }}
                        name={`${q.id}-${opt.key}`}
                        disabled={locked}
                        checked={current[opt.key] === true}
                        onChange={() => setAnswer(q.id, { ...current, [opt.key]: true })}
                      />{' '}
                      Đúng
                    </label>
                    <label style={{ margin: 0 }}>
                      <input
                        type="radio"
                        style={{ width: 'auto' }}
                        name={`${q.id}-${opt.key}`}
                        disabled={locked}
                        checked={current[opt.key] === false}
                        onChange={() => setAnswer(q.id, { ...current, [opt.key]: false })}
                      />{' '}
                      Sai
                    </label>
                  </span>
                </div>
              )
            })}
          </div>
        )}

        {q.part === 'short_answer' && (
          // CỐ Ý dùng type="text" (KHÔNG dùng type="number" / inputMode="decimal"):
          //  - type="number" trên Chrome trả về chuỗi rỗng khi gõ "1,5" -> mất bài làm;
          //  - inputMode="decimal" trên iPhone không có phím dấu trừ "-".
          // Máy chủ tự chuẩn hoá: 1,5 = 1.5 ; ,5 = 0,5 ; −2 = -2 (xem sa_normalize).
          <input
            type="text"
            inputMode="text"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={20}
            value={(answers[q.id] as string) || ''}
            disabled={locked}
            onChange={(e) => setAnswer(q.id, e.target.value)}
            placeholder="Nhập đáp số, VD: -1,5 hoặc -1.5 (dấu phẩy hay dấu chấm đều được)"
          />
        )}
      </div>
    )
  }

  function renderEssay(q: Question, label: string) {
    const imgs = essayImages[q.id] || []
    const busy = uploading[q.id]
    const full = imgs.length >= MAX_ESSAY_IMAGES
    const markPicking = () => {
      pickingUntilRef.current = Date.now() + PICKING_GRACE_MS
    }
    return (
      <div className="question-block" key={q.id}>
        <b>{label}</b> <span className="badge">{q.points} điểm</span>
        <MathRenderer html={q.content_html} />
        <div className="explanation" style={{ marginTop: 8 }}>
          <b>Bài làm:</b> làm ra giấy, ghi rõ "{label}", rồi chụp ảnh rõ nét, đủ sáng, không bị nghiêng (tối đa{' '}
          {MAX_ESSAY_IMAGES} ảnh cho câu này).
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '10px 0' }}>
            {imgs.map((im, i) => (
              <div key={im.path} style={{ position: 'relative' }}>
                <a href={im.url} target="_blank" rel="noreferrer">
                  <img
                    src={im.url}
                    alt={`Trang ${i + 1}`}
                    style={{ width: 96, height: 128, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--border-strong)' }}
                  />
                </a>
                <button
                  type="button"
                  onClick={() => handleRemove(q.id, im)}
                  disabled={submitting}
                  title="Xóa ảnh này"
                  style={{
                    position: 'absolute', top: -8, right: -8, width: 26, height: 26, borderRadius: '50%',
                    border: 'none', background: 'var(--danger)', color: 'white', cursor: 'pointer', fontWeight: 700,
                  }}
                >
                  ×
                </button>
                <div style={{ fontSize: 11, textAlign: 'center' }}>Trang {i + 1}</div>
              </div>
            ))}
          </div>
          {busy ? (
            <p style={{ margin: 0 }}>⏳ {busy}</p>
          ) : full ? (
            <p style={{ margin: 0, fontSize: 12.5 }}>Đã đủ {MAX_ESSAY_IMAGES} ảnh. Muốn thay ảnh thì bấm × để xóa ảnh cũ.</p>
          ) : (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <label className="btn" style={{ display: 'inline-flex', cursor: 'pointer' }} onClick={markPicking}>
                📷 Chụp ảnh
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  style={{ display: 'none' }}
                  disabled={submitting}
                  onChange={(e) => {
                    handleFiles(q.id, e.target.files)
                    e.target.value = ''
                  }}
                />
              </label>
              <label className="btn secondary" style={{ display: 'inline-flex', cursor: 'pointer' }} onClick={markPicking}>
                🖼 Chọn ảnh có sẵn
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  style={{ display: 'none' }}
                  disabled={submitting}
                  onChange={(e) => {
                    handleFiles(q.id, e.target.files)
                    e.target.value = ''
                  }}
                />
              </label>
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="container">
      <div className="card" style={{ position: 'sticky', top: 0, zIndex: 5 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <b>{phase === 'grace' ? 'Thời gian tải ảnh bài tự luận' : 'Đang làm bài'}</b>
          <span className={`timer ${isUrgent ? 'urgent' : ''}`}>⏱ {clock}</span>
        </div>
        {phase === 'main' && saveState !== 'idle' && (
          <p style={{ fontSize: 12, margin: '4px 0 0', color: saveState === 'error' ? 'var(--danger)' : 'var(--muted)' }}>
            {saveState === 'saving'
              ? 'Đang lưu tạm bài làm...'
              : saveState === 'saved'
              ? '✓ Đã lưu tạm bài làm'
              : '⚠ Chưa lưu tạm được (kiểm tra mạng) — bài vẫn nộp bình thường khi bấm Nộp bài'}
          </p>
        )}
        {secondsLeft === 0 && (
          <p style={{ fontSize: 13, margin: '6px 0 0', color: 'var(--danger)' }}>
            ⏳ Hết giờ — hệ thống đang tự nộp bài (nếu mất mạng sẽ tự thử lại, đừng đóng trang).
          </p>
        )}
        {phase === 'grace' && (
          <p style={{ fontSize: 13, margin: '6px 0 0', color: 'var(--danger)' }}>
            Đã hết giờ làm bài — Phần I, II, III đã khóa. Bạn chỉ còn thời gian này để chụp/tải ảnh bài làm Phần IV rồi
            bấm "Nộp bài". Hết giờ hệ thống tự nộp.
          </p>
        )}
        {tabSwitchCount > 0 && phase === 'main' && (
          <p style={{ fontSize: 12.5, color: 'var(--danger)', margin: '6px 0 0' }}>
            ⚠ Hệ thống ghi nhận bạn đã rời khỏi màn hình làm bài {tabSwitchCount} lần. Vui lòng ở lại đúng trang này cho
            đến khi nộp bài.
          </p>
        )}
      </div>

      {hasEssay
        ? groupByPart(questions).map((g) => (
            <div key={g.part}>
              <h3 style={{ margin: '18px 0 8px' }}>{PART_TITLES[g.part]}</h3>
              {g.items.map(({ q, no }) =>
                q.part === 'essay' ? renderEssay(q, `Câu ${no}`) : renderObjective(q, `Câu ${no}`),
              )}
            </div>
          ))
        : questions.map((q, idx) => renderObjective(q, `Câu ${idx + 1}`))}

      <button className="btn" onClick={() => handleSubmit(false)} disabled={submitting}>
        {submitting ? 'Đang nộp bài...' : 'Nộp bài'}
      </button>
    </div>
  )
}
