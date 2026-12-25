import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { Question, StudentAnswer, TrueFalseOption, MCQOption, EssayImage } from '../types'
import MathRenderer from '../components/MathRenderer'
import { PART_TITLES, groupByPart } from '../utils/examParts'
import { MAX_ESSAY_IMAGES, compressImage, listEssays, removeEssayImage, uploadEssayImage } from '../utils/essayApi'
import { callRpc, retryMessage, sleep } from '../utils/net'
import { Answers, clearDraft, pruneDrafts, readDraft, writeDraft } from '../utils/examDraft'
import { enterExam, fetchExamContent } from '../utils/examSession'

type Phase = 'main' | 'grace' | 'ended'
type SaveState = 'idle' | 'local' | 'synced' | 'offline' | 'unsaved'
type SubmitOutcome = 'done' | 'busy' | 'retry' | 'rejected'

const PICKING_GRACE_MS = 120_000 // mở camera/thư viện ảnh để tải bài tự luận không tính là "rời tab"
const LATE_LIMIT_MS = 5 * 60_000 // khớp late_submit_allowance() trong schema_performance.sql
const SUBMIT_JITTER_MS = 5000 // hết giờ: mỗi máy nộp lệch nhau 0–5 giây để máy chủ không bị dồn

const SAVE_TEXT: Record<Exclude<SaveState, 'idle'>, string> = {
  local: '✓ Đã lưu trên máy này',
  synced: '✓ Đã lưu trên máy này và trên máy chủ',
  offline: '✓ Đã lưu trên máy này — chưa gửi được lên máy chủ, hệ thống sẽ tự gửi lại',
  unsaved: '⚠ Trình duyệt không cho lưu tạm trên máy — đừng đóng hoặc tải lại trang, nhớ bấm Nộp bài',
}

/** Khoảng nghỉ giữa 2 lần đồng bộ: ~60 giây, lệch ngẫu nhiên. Máy không lưu nháp được thì gửi dày hơn. */
function syncDelay(state: SaveState): number {
  const base = state === 'unsaved' ? 15_000 : state === 'offline' ? 25_000 : 60_000
  return base + Math.random() * base * 0.25
}

export default function StudentExamTake() {
  const { examId } = useParams()
  const { student } = useAuth()
  const navigate = useNavigate()
  const ids = { p_exam_id: examId, p_student_id: student!.id }

  const [questions, setQuestions] = useState<Question[]>([])
  const [answers, setAnswers] = useState<Answers>({})
  const [error, setError] = useState<{ message: string; canRetry: boolean } | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadNote, setLoadNote] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [tabSwitchCount, setTabSwitchCount] = useState(0)
  const [hasEssay, setHasEssay] = useState(false)
  const [phase, setPhase] = useState<Phase>('main')
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null)
  const [essayImages, setEssayImages] = useState<Record<string, EssayImage[]>>({})
  const [uploading, setUploading] = useState<Record<string, string>>({}) // question_id -> thông báo tiến trình
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const [submitting, setSubmitting] = useState(false)
  const [submitNote, setSubmitNote] = useState<string | null>(null)

  const mountedRef = useRef(true)
  const submittingRef = useRef(false)
  const doneRef = useRef(false) // máy chủ đã xác nhận nộp bài
  const lockedRef = useRef(false) // hết giờ Phần I–III: không sửa đáp án được nữa
  const autoStartedRef = useRef(false)
  const tabSwitchRef = useRef(0)
  const answersRef = useRef<Answers>({})
  const startedAtRef = useRef('')
  const dirtyRef = useRef(false) // còn đáp án chưa gửi lên máy chủ
  const syncingRef = useRef(false)
  const saveStateRef = useRef<SaveState>('idle')
  const offsetRef = useRef(0) // giờ máy chủ - giờ máy học sinh
  const mainDeadlineRef = useRef<number>(0)
  const finalDeadlineRef = useRef<number>(0)
  const pickingUntilRef = useRef(0)
  const unloadingRef = useRef(false) // đang F5/đóng trang — không tính là "rời tab"
  const hasEssayRef = useRef(false)

  const serverNow = () => Date.now() + offsetRef.current

  function showSave(state: SaveState) {
    saveStateRef.current = state
    setSaveState(state)
  }

  // ---------- KHỞI TẠO ----------
  useEffect(() => {
    let cancelled = false
    mountedRef.current = true

    async function init() {
      setLoading(true)
      setError(null)
      pruneDrafts()
      const onRetry = (i: Parameters<typeof retryMessage>[0]) => {
        if (!cancelled) setLoadNote(retryMessage(i))
      }

      const entered = await enterExam(examId!, student!.id, onRetry)
      if (cancelled) return
      if (entered.kind === 'submitted') {
        navigate(`/student/exams/${examId}/result`, { replace: true })
        return
      }
      if (entered.kind === 'error') {
        setError(entered)
        setLoading(false)
        return
      }
      const { info } = entered

      const content = await fetchExamContent(examId!, student!.id, info.content_version, onRetry)
      if (cancelled) return
      if (content.error || content.questions.length === 0) {
        setError({ message: 'Không tải được đề thi. ' + (content.error?.message || ''), canRetry: true })
        setLoading(false)
        return
      }

      offsetRef.current = new Date(info.server_now).getTime() - Date.now()
      mainDeadlineRef.current = new Date(info.main_deadline!).getTime()
      finalDeadlineRef.current = new Date(info.final_deadline || info.main_deadline!).getTime()
      lockedRef.current = !!info.objective_locked_at
      startedAtRef.current = info.started_at

      // Nháp trên máy còn phần chưa gửi được -> ghép đè lên bản máy chủ (trừ khi phần trắc nghiệm đã khóa).
      const draft = readDraft(examId!, student!.id, info.started_at)
      const useDraft = !!draft?.dirty && !lockedRef.current
      const restored: Answers = { ...(info.answers || {}), ...(useDraft ? draft!.answers : {}) }
      answersRef.current = restored
      dirtyRef.current = useDraft
      tabSwitchRef.current = draft?.tabSwitches || 0
      setTabSwitchCount(tabSwitchRef.current)
      setAnswers(restored)
      if (Object.keys(restored).length > 0) showSave(useDraft ? 'local' : 'synced')
      setQuestions(content.questions)
      hasEssayRef.current = !!info.has_essay // cập nhật ngay, không chờ render (tick() chạy liền sau)
      setHasEssay(!!info.has_essay)

      if (info.has_essay) {
        try {
          const list = await listEssays(examId!, student!.id)
          const map: Record<string, EssayImage[]> = {}
          for (const e of list) map[e.question_id] = e.images
          if (!cancelled) setEssayImages(map)
        } catch (e) {
          // Không chặn làm bài; ảnh đã tải vẫn còn trên máy chủ
          console.warn('Không tải được danh sách ảnh tự luận', e)
        }
      }
      if (cancelled) return
      setLoading(false)
      tickRef.current()
    }
    init()
    return () => {
      cancelled = true
      mountedRef.current = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examId, reloadKey])

  // ---------- LƯU NHÁP: trên máy ngay lập tức, lên máy chủ định kỳ ----------
  function saveDraft(): boolean {
    return writeDraft(examId!, student!.id, {
      startedAt: startedAtRef.current,
      answers: answersRef.current,
      dirty: dirtyRef.current,
      tabSwitches: tabSwitchRef.current,
    })
  }

  function setAnswer(qid: string, value: StudentAnswer) {
    if (lockedRef.current || submittingRef.current || doneRef.current) return
    const next = { ...answersRef.current, [qid]: value }
    answersRef.current = next
    dirtyRef.current = true
    setAnswers(next)
    showSave(saveDraft() ? 'local' : 'unsaved')
  }

  /** Gửi đáp án lên máy chủ nếu có thay đổi. Mỗi lúc chỉ 1 lượt gửi để bản cũ không đè bản mới. */
  async function syncAnswers() {
    if (syncingRef.current || !dirtyRef.current || lockedRef.current || submittingRef.current || doneRef.current) return
    syncingRef.current = true
    const sent = answersRef.current
    const r = await callRpc<boolean>('save_attempt_progress', { ...ids, p_answers: sent }, { retries: 0, timeoutMs: 15_000 })
    syncingRef.current = false
    if (submittingRef.current || doneRef.current || !mountedRef.current) return
    if (r.error) {
      if (saveStateRef.current !== 'unsaved') showSave('offline')
    } else if (r.data !== false && answersRef.current === sent) {
      dirtyRef.current = false
      saveDraft()
      showSave('synced')
    }
  }

  useEffect(() => {
    if (loading || error) return
    let timer: ReturnType<typeof setTimeout>
    const schedule = () => {
      timer = setTimeout(async () => {
        await syncAnswers()
        schedule()
      }, syncDelay(saveStateRef.current))
    }
    schedule()
    window.addEventListener('online', syncAnswers)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('online', syncAnswers)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, error])

  // ---------- GIÁM SÁT RỜI TAB ----------
  useEffect(() => {
    if (loading || error) return
    function handleVisibilityChange() {
      if (document.hidden) {
        syncAnswers() // gửi ngay khi rời màn hình (mở camera, chuyển app...)
        if (submittingRef.current || doneRef.current || lockedRef.current) return
        if (unloadingRef.current || Date.now() < pickingUntilRef.current) return // F5, hoặc đang chụp/chọn ảnh bài tự luận
        tabSwitchRef.current += 1
        setTabSwitchCount(tabSwitchRef.current)
        saveDraft()
        callRpc('report_tab_switch', { ...ids, p_count: tabSwitchRef.current }, { retries: 0 })
      } else if (pickingUntilRef.current) {
        setTimeout(() => {
          pickingUntilRef.current = 0
        }, 1500)
      }
    }
    function handlePageHide() {
      unloadingRef.current = true
      syncAnswers()
    }
    function handlePageShow() {
      unloadingRef.current = false
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('pagehide', handlePageHide)
    window.addEventListener('pageshow', handlePageShow)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('pagehide', handlePageHide)
      window.removeEventListener('pageshow', handlePageShow)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examId, loading, error])

  // ---------- ĐỒNG HỒ ----------
  const tickRef = useRef<() => void>(() => undefined)
  tickRef.current = () => {
    if (doneRef.current || !mainDeadlineRef.current) return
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
    lockedRef.current = true
    setPhase('ended')
    setSecondsLeft(0)
    if (!autoStartedRef.current) {
      autoStartedRef.current = true
      autoSubmit()
    }
  }

  useEffect(() => {
    if (loading || error) return
    const t = setInterval(() => tickRef.current(), 1000)
    return () => clearInterval(t)
  }, [loading, error])

  /** Hết giờ Phần I–III (đề có tự luận): khóa trên máy ngay, rồi gửi lên máy chủ cho tới khi được xác nhận. */
  async function lockObjective() {
    lockedRef.current = true
    await sleep(Math.random() * SUBMIT_JITTER_MS)
    while (mountedRef.current && !submittingRef.current && !doneRef.current) {
      const r = await callRpc('lock_objective_answers', {
        ...ids,
        p_answers: answersRef.current,
        p_tab_switch_count: tabSwitchRef.current,
      })
      if (!r.error || !r.error.transient) {
        if (!r.error) {
          dirtyRef.current = false
          saveDraft()
        }
        return
      }
      await sleep(5000 + Math.random() * 10_000)
    }
  }

  // ---------- TẢI ẢNH BÀI TỰ LUẬN ----------
  async function handleFiles(qid: string, files: FileList | null) {
    if (!files || files.length === 0 || submittingRef.current || doneRef.current) return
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
  /**
   * QUAN TRỌNG: điểm Phần I–III được tính TẠI SERVER (hàm submit_attempt) bằng đáp án thật;
   * Phần IV do AI chấm sau khi nộp (trang kết quả) rồi tự cộng vào tổng điểm.
   * Gọi lại nhiều lần vẫn an toàn: máy chủ chỉ nhận lần nộp đầu tiên, các lần sau trả lại điểm đã chấm.
   */
  async function submit(): Promise<SubmitOutcome> {
    if (doneRef.current) return 'done'
    if (submittingRef.current) return 'busy'
    submittingRef.current = true
    setSubmitting(true)
    setSubmitNote('Đang nộp bài... Vui lòng không đóng trang.')
    const r = await callRpc<number>(
      'submit_attempt',
      { ...ids, p_answers: answersRef.current, p_tab_switch_count: tabSwitchRef.current },
      { onRetry: (i) => setSubmitNote(retryMessage(i) + ' Bài làm vẫn được giữ trên máy, đừng đóng trang.') },
    )
    if (r.error) {
      submittingRef.current = false
      setSubmitting(false)
      setSubmitNote(
        r.error.transient
          ? 'Chưa nộp được bài: ' + r.error.message + ' Bài làm vẫn được giữ trên máy — bấm "Nộp bài" để thử lại.'
          : 'Nộp bài thất bại: ' + r.error.message + ' Hãy chụp màn hình này và báo ngay cho giáo viên.',
      )
      return r.error.transient ? 'retry' : 'rejected'
    }
    doneRef.current = true
    if (dirtyRef.current && !hasEssayRef.current && serverNow() > mainDeadlineRef.current + LATE_LIMIT_MS) {
      // Máy chủ chỉ chấm phần đã nhận trước hạn -> giữ nháp trên máy để cô đối chiếu khi cần.
      alert(
        'Bài được nộp quá 5 phút sau khi hết giờ nên máy chủ chấm theo đáp án đã gửi lên trước đó. ' +
          'Các đáp án chưa gửi được vẫn còn trong máy này — hãy báo giáo viên.',
      )
    } else clearDraft(examId!, student!.id)
    if (mountedRef.current) navigate(`/student/exams/${examId}/result`)
    return 'done'
  }

  /** Hết giờ: chờ ngẫu nhiên 0–5 giây rồi nộp; vẫn lỗi thì tiếp tục thử theo từng đợt khi trang còn mở. */
  async function autoSubmit() {
    setSubmitNote('Hết giờ — hệ thống đang tự nộp bài. Vui lòng không đóng trang.')
    await sleep(Math.random() * SUBMIT_JITTER_MS)
    for (;;) {
      const outcome = await submit()
      if (outcome === 'done' || outcome === 'rejected' || !mountedRef.current) return
      await sleep(outcome === 'busy' ? 2000 : 10_000 + Math.random() * 10_000)
    }
  }

  function handleSubmitClick() {
    if (submittingRef.current || doneRef.current) return
    if (Object.keys(uploading).length > 0) {
      alert('Đang tải ảnh lên, vui lòng đợi tải xong rồi nộp bài.')
      return
    }
    if (phase !== 'ended') {
      const missing = questions.filter((q) => q.part === 'essay' && !(essayImages[q.id] || []).length).length
      const msg =
        (missing > 0 ? `Còn ${missing} câu tự luận CHƯA tải ảnh bài làm (sẽ bị 0 điểm).\n` : '') +
        'Bạn chắc chắn muốn nộp bài? Sau khi nộp không sửa được nữa.'
      if (!window.confirm(msg)) return
    }
    submit()
  }

  if (loading) return <div className="container">{loadNote || 'Đang tải đề thi...'}</div>
  if (error)
    return (
      <div className="container">
        <div className="card">
          <p style={{ color: 'var(--danger)' }}>{error.message}</p>
          {error.canRetry && (
            <button
              className="btn"
              onClick={() => {
                setLoadNote(null)
                setReloadKey((k) => k + 1)
              }}
            >
              Thử lại
            </button>
          )}
        </div>
      </div>
    )

  const s = secondsLeft || 0
  const hh = Math.floor(s / 3600)
  const mm = Math.floor((s % 3600) / 60)
  const ss = s % 60
  const clock = `${hh > 0 ? hh + ':' : ''}${mm.toString().padStart(2, '0')}:${ss.toString().padStart(2, '0')}`
  const isUrgent = phase === 'grace' ? s < 120 : s < 300
  const locked = phase !== 'main' || submitting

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
          <b>{phase === 'grace' ? 'Thời gian tải ảnh bài tự luận' : phase === 'ended' ? 'Hết giờ làm bài' : 'Đang làm bài'}</b>
          <span className={`timer ${isUrgent ? 'urgent' : ''}`}>⏱ {clock}</span>
        </div>
        {phase === 'main' && saveState !== 'idle' && (
          <p style={{ fontSize: 12, margin: '4px 0 0', color: saveState === 'unsaved' ? 'var(--danger)' : 'var(--muted)' }}>
            {SAVE_TEXT[saveState]}
          </p>
        )}
        {submitNote && (
          <p role="status" style={{ fontSize: 13, margin: '6px 0 0', color: 'var(--danger)' }}>
            ⏳ {submitNote}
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

      <button className="btn" onClick={handleSubmitClick} disabled={submitting}>
        {submitting ? 'Đang nộp bài...' : 'Nộp bài'}
      </button>
    </div>
  )
}
