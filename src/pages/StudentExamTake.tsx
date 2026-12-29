import { SyntheticEvent, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { v4 as uuid } from 'uuid'
import { useAuth } from '../context/AuthContext'
import { Question, StudentAnswer, TrueFalseOption, MCQOption, EssayImage } from '../types'
import MathRenderer from '../components/MathRenderer'
import { PART_TITLES, groupByPart } from '../utils/examParts'
import { MAX_ESSAY_IMAGES, compressImage, listEssays, removeEssayImage, uploadEssayImage } from '../utils/essayApi'
import { callRpc, retryMessage, sleep } from '../utils/net'
import { Answers, clearDraft, pruneDrafts, readDraft, writeDraft } from '../utils/examDraft'
import { enterExam, fetchExamContent, submitExam } from '../utils/examSession'
import { shuffleExam } from '../utils/examShuffle'
import ExamQuestionNav, { NavGroup, NavStatus } from '../components/ExamQuestionNav'

type Phase = 'main' | 'grace' | 'ended'
type SaveState = 'idle' | 'local' | 'synced' | 'offline' | 'unsaved'
type SubmitOutcome = 'done' | 'busy' | 'retry' | 'rejected'

const PICKING_GRACE_MS = 120_000 // mở camera/thư viện ảnh để tải bài tự luận không tính là "rời tab"
const LATE_LIMIT_MS = 5 * 60_000 // khớp late_submit_allowance() trong schema_performance.sql
const SUBMIT_JITTER_MS = 8000 // hết giờ: mỗi máy nộp lệch nhau 0–8 giây để máy chủ không bị dồn
const BLUR_GRACE_MS = 1500 // cửa sổ mất tiêu điểm quá 1,5 giây mới tính là rời màn hình

const SAVE_TEXT: Record<Exclude<SaveState, 'idle'>, string> = {
  local: '✓ Đã lưu trên máy',
  synced: '✓ Đã đồng bộ',
  offline: '⚠ Đang mất mạng - bài làm vẫn được giữ an toàn',
  unsaved: '⚠ Trình duyệt không cho lưu tạm trên máy. Đừng đóng hoặc tải lại trang.',
}

interface Rules {
  fullscreen: boolean
  maxViolations: number
}

const canFullscreen = () => !!document.fullscreenEnabled && !!document.documentElement.requestFullscreen
// Máy cảm ứng: kéo thanh thông báo hay mở bàn phím cũng làm mất tiêu điểm -> chỉ xét khi trang bị ẩn hẳn.
const hasMouse = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches

/** Khoảng nghỉ giữa 2 lần đồng bộ: 20 giây + lệch ngẫu nhiên 0–5 giây giữa các máy. */
function syncDelay(): number {
  return 20_000 + Math.random() * 5000
}

export default function StudentExamTake() {
  const { examId } = useParams()
  // Tên đề do trang Bài thi chuyển sang (còn nguyên khi F5); mở thẳng bằng link thì không có
  const examTitle = (useLocation().state as { title?: string } | null)?.title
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
  const [rules, setRules] = useState<Rules>({ fullscreen: false, maxViolations: 0 })
  const [flagged, setFlagged] = useState<string[]>([])
  const [awayWarning, setAwayWarning] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [isFull, setIsFull] = useState(() => !!document.fullscreenElement)
  const [forced, setForced] = useState(false) // tự nộp do rời màn hình quá số lần cho phép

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
  const rulesRef = useRef<Rules>({ fullscreen: false, maxViolations: 0 })
  const flaggedRef = useRef<string[]>([])
  const submitKeyRef = useRef('')
  const awayRef = useRef(false) // đang trong một lần rời màn hình (chỉ tính 1 lần cho tới khi quay lại)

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
      tabSwitchRef.current = Math.max(draft?.tabSwitches || 0, info.tab_switch_count || 0)
      submitKeyRef.current = draft?.submitKey || uuid()
      flaggedRef.current = draft?.flagged || []
      setFlagged(flaggedRef.current)
      rulesRef.current = { fullscreen: !!info.require_fullscreen && canFullscreen(), maxViolations: info.max_violations || 0 }
      setRules(rulesRef.current)
      setTabSwitchCount(tabSwitchRef.current)
      setAnswers(restored)
      if (Object.keys(restored).length > 0) showSave(useDraft ? 'local' : 'synced')
      setQuestions(
        shuffleExam(content.questions, `${examId}:${student!.id}`, {
          questions: !!info.shuffle_questions,
          options: !!info.shuffle_options,
        }),
      )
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
      saveDraft() // giữ khóa nộp bài qua F5
      setLoading(false)
      tickRef.current()
      if (tooManyAways()) forceSubmit()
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
      submitKey: submitKeyRef.current,
      flagged: flaggedRef.current,
    })
  }

  function setAnswer(qid: string, value: StudentAnswer) {
    if (lockedRef.current || submittingRef.current || doneRef.current) return
    const next = { ...answersRef.current, [qid]: value }
    answersRef.current = next
    dirtyRef.current = true
    setAnswers(next)
    showSave(!saveDraft() ? 'unsaved' : navigator.onLine ? 'local' : 'offline')
  }

  function toggleFlag(qid: string) {
    const cur = flaggedRef.current
    flaggedRef.current = cur.includes(qid) ? cur.filter((x) => x !== qid) : [...cur, qid]
    setFlagged(flaggedRef.current)
    saveDraft()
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
      }, syncDelay())
    }
    schedule()
    let onlineTimer: ReturnType<typeof setTimeout>
    const onOnline = () => {
      if (saveStateRef.current === 'offline') showSave(dirtyRef.current ? 'local' : 'synced')
      clearTimeout(onlineTimer)
      onlineTimer = setTimeout(syncAnswers, Math.random() * 3000) // cả lớp có mạng lại cùng lúc -> giãn ra
    }
    const onOffline = () => {
      if (saveStateRef.current !== 'unsaved') showSave('offline')
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      clearTimeout(timer)
      clearTimeout(onlineTimer)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, error])

  // ---------- GIÁM SÁT RỜI MÀN HÌNH ----------
  const tooManyAways = () =>
    rulesRef.current.maxViolations > 0 && !hasEssayRef.current && tabSwitchRef.current > rulesRef.current.maxViolations

  function recordAway() {
    if (awayRef.current || submittingRef.current || doneRef.current || lockedRef.current) return
    if (unloadingRef.current || Date.now() < pickingUntilRef.current) return // F5, hoặc đang chụp/chọn ảnh bài tự luận
    awayRef.current = true
    tabSwitchRef.current += 1
    setTabSwitchCount(tabSwitchRef.current)
    saveDraft()
    callRpc('report_tab_switch', { ...ids, p_count: tabSwitchRef.current }, { retries: 0 })
    if (tooManyAways()) forceSubmit()
    else setAwayWarning(true)
  }

  /** Rời màn hình quá số lần cô cho phép: khóa bài và nộp ngay. */
  function forceSubmit() {
    if (autoStartedRef.current || doneRef.current) return
    autoStartedRef.current = true
    lockedRef.current = true
    setForced(true)
    setAwayWarning(false)
    setPhase('ended')
    autoSubmit('Em đã rời màn hình quá số lần cho phép. Hệ thống đang nộp bài, đừng đóng trang.', 0)
  }

  // ---------- CHẾ ĐỘ THI: ẩn thanh menu, theo dõi toàn màn hình ----------
  useEffect(() => {
    if (loading || error) return
    document.documentElement.classList.add('exam-mode')
    const onChange = () => setIsFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', onChange)
    return () => {
      document.documentElement.classList.remove('exam-mode')
      document.removeEventListener('fullscreenchange', onChange)
      if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined)
    }
  }, [loading, error])

  function goFullscreen() {
    document.documentElement.requestFullscreen().catch(() => {
      // Trình duyệt từ chối: không để học sinh bị kẹt ngoài màn hình chờ
      rulesRef.current = { ...rulesRef.current, fullscreen: false }
      setRules(rulesRef.current)
    })
  }

  useEffect(() => {
    if (loading || error) return
    function handleVisibilityChange() {
      if (document.hidden) {
        syncAnswers() // gửi ngay khi rời màn hình (mở camera, chuyển app...)
        recordAway()
        return
      }
      handleReturn()
      if (pickingUntilRef.current) {
        setTimeout(() => {
          pickingUntilRef.current = 0
        }, 1500)
      }
    }
    // Mở cửa sổ khác đè lên hoặc đặt cạnh trang thi: trang không bị ẩn nhưng mất tiêu điểm.
    let blurTimer: ReturnType<typeof setTimeout>
    function handleBlur() {
      if (!hasMouse()) return
      clearTimeout(blurTimer)
      blurTimer = setTimeout(() => {
        if (!document.hasFocus()) recordAway()
      }, BLUR_GRACE_MS)
    }
    function handleReturn() {
      clearTimeout(blurTimer)
      awayRef.current = false
    }
    function handlePageHide() {
      unloadingRef.current = true
      syncAnswers()
    }
    function handlePageShow() {
      unloadingRef.current = false
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('blur', handleBlur)
    window.addEventListener('focus', handleReturn)
    window.addEventListener('pagehide', handlePageHide)
    window.addEventListener('pageshow', handlePageShow)
    return () => {
      clearTimeout(blurTimer)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('blur', handleBlur)
      window.removeEventListener('focus', handleReturn)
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
    setConfirming(false)
    setAwayWarning(false)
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
    const r = await submitExam(examId!, student!.id, answersRef.current, submitKeyRef.current, tabSwitchRef.current, (i) =>
      setSubmitNote(retryMessage(i) + ' Bài làm vẫn được giữ trên máy, đừng đóng trang.'),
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
    if (r.receipt?.duplicate && !r.receipt.same_key) {
      alert('Bài thi này đã được nộp trước đó từ một thiết bị hoặc tab khác. Máy chủ giữ bài nộp đầu tiên.')
    } else if (dirtyRef.current && !hasEssayRef.current && serverNow() > mainDeadlineRef.current + LATE_LIMIT_MS) {
      // Máy chủ chỉ chấm phần đã nhận trước hạn -> giữ nháp trên máy để cô đối chiếu khi cần.
      alert(
        'Bài được nộp quá 5 phút sau khi hết giờ nên máy chủ chấm theo đáp án đã gửi lên trước đó. ' +
          'Các đáp án chưa gửi được vẫn còn trong máy này — hãy báo giáo viên.',
      )
    } else clearDraft(examId!, student!.id)
    if (mountedRef.current) navigate(`/student/exams/${examId}/result`)
    return 'done'
  }

  /** Hết giờ: chờ ngẫu nhiên 0–8 giây rồi nộp; vẫn lỗi thì tiếp tục thử theo từng đợt khi trang còn mở. */
  async function autoSubmit(note = 'Hết giờ. Hệ thống đang tự nộp bài, đừng đóng trang.', jitterMs = SUBMIT_JITTER_MS) {
    setSubmitNote(note)
    await sleep(Math.random() * jitterMs)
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
    if (phase === 'ended') submit()
    else setConfirming(true)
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

  function statusOf(q: Question): NavStatus {
    if (q.part === 'essay') return (essayImages[q.id] || []).length > 0 ? 'done' : 'todo'
    const a = answers[q.id]
    if (q.part !== 'true_false') return typeof a === 'string' && a.trim() !== '' ? 'done' : 'todo'
    const total = ((q.options as TrueFalseOption[]) || []).length
    const picked = a && typeof a === 'object' ? Object.values(a).filter((v) => typeof v === 'boolean').length : 0
    return picked === 0 ? 'todo' : picked < total ? 'partial' : 'done'
  }

  // Đề có tự luận: đánh số lại từ 1 ở mỗi phần; đề 3 phần: đánh số liên tục như trước.
  const sections = hasEssay
    ? groupByPart(questions).map((g) => ({ title: PART_TITLES[g.part], items: g.items }))
    : [{ title: '', items: questions.map((q, i) => ({ q, no: i + 1 })) }]
  const navGroups: NavGroup[] = sections.map((g) => ({
    title: g.title.split('.')[0],
    items: g.items.map(({ q, no }) => ({ id: q.id, no, status: statusOf(q), flagged: flagged.includes(q.id) })),
  }))
  const navItems = navGroups.flatMap((g) => g.items)
  const unfinished = navItems.filter((i) => i.status !== 'done').length
  const missingEssay = questions.filter((q) => q.part === 'essay' && statusOf(q) === 'todo').length
  const needFullscreen = rules.fullscreen && !isFull && phase === 'main' && !submitting
  const block = (e: SyntheticEvent) => {
    e.preventDefault()
    e.stopPropagation()
  }

  function renderHead(q: Question, label: string) {
    const on = flagged.includes(q.id)
    return (
      <div className="question-head">
        <b>{label}</b> <span className="badge">{q.points} điểm</span>
        <button type="button" className="flag-btn" aria-pressed={on} onClick={() => toggleFlag(q.id)}>
          {on ? '🚩 Đang đánh dấu' : '⚑ Xem lại sau'}
        </button>
      </div>
    )
  }

  function renderObjective(q: Question, label: string) {
    return (
      <div className="question-block" key={q.id} id={`cau-${q.id}`}>
        {renderHead(q, label)}
        <MathRenderer html={q.content_html} />

        {q.part === 'mcq' && (
          <div>
            {((q.options as MCQOption[]) || []).map((opt, i) => (
              <label
                key={opt.key}
                className={`tf-row exam-option ${answers[q.id] === opt.key ? 'picked' : ''}`}
                style={{ cursor: locked ? 'default' : undefined }}
              >
                <input
                  type="radio"
                  style={{ width: 'auto', marginBottom: 0 }}
                  name={q.id}
                  disabled={locked}
                  checked={answers[q.id] === opt.key}
                  onChange={() => setAnswer(q.id, opt.key)}
                />
                {/* Chữ cái theo vị trí hiển thị; bài làm lưu theo chữ cái gốc nên chấm vẫn đúng khi đảo */}
                <b>{'ABCD'[i] ?? opt.key}.</b> <MathRenderer html={opt.html} />
              </label>
            ))}
          </div>
        )}

        {q.part === 'true_false' && (
          <div>
            {((q.options as TrueFalseOption[]) || []).map((opt) => {
              const current = (answers[q.id] as Record<string, boolean>) || {}
              return (
                <div className="tf-row tf-statement" key={opt.key}>
                  <b>{opt.key})</b>
                  <MathRenderer html={opt.html} className="" />
                  <span className="tf-choices">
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
      <div className="question-block" key={q.id} id={`cau-${q.id}`}>
        {renderHead(q, label)}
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
    <div className="exam-page">
      <div className="exam-head">
        <div className="exam-head-row">
          <div className="exam-head-text">
            <b className={`exam-title ${phase === 'main' && !forced && saveState !== 'idle' ? 'wide-only' : ''}`}>
              {forced
                ? 'Đã khóa bài'
                : phase === 'grace'
                  ? 'Thời gian tải ảnh bài tự luận'
                  : phase === 'ended'
                    ? 'Hết giờ làm bài'
                    : examTitle || 'Đang làm bài'}
            </b>
            {phase === 'main' && saveState !== 'idle' && (
              <div className={`save-chip ${saveState}`} role="status">
                {SAVE_TEXT[saveState]}
              </div>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {!isFull && phase === 'main' && canFullscreen() && (
              <button type="button" className="flag-btn" aria-label="Toàn màn hình" onClick={goFullscreen}>
                ⛶<span className="wide-only"> Toàn màn hình</span>
              </button>
            )}
            <span className={`timer ${isUrgent ? 'urgent' : ''}`}>⏱ {clock}</span>
            <button type="button" className="btn accent exam-submit" onClick={handleSubmitClick} disabled={submitting}>
              {submitting ? 'Đang nộp...' : 'Nộp bài'}
            </button>
          </div>
        </div>
        {submitNote && (
          <p role="status" className="exam-alert">
            ⏳ {submitNote}
          </p>
        )}
        {phase === 'grace' && (
          <p className="exam-alert">
            Đã hết giờ làm bài, Phần I, II, III đã khóa. Em chỉ còn thời gian này để chụp/tải ảnh bài làm Phần IV rồi bấm
            "Nộp bài". Hết giờ hệ thống tự nộp.
          </p>
        )}
        {tabSwitchCount > 0 && phase === 'main' && (
          <p className="exam-alert">
            ⚠ Đã rời màn hình làm bài {tabSwitchCount}
            {rules.maxViolations > 0 && !hasEssay ? `/${rules.maxViolations}` : ''} lần.
          </p>
        )}
      </div>

      <div className="exam-layout">
        <div
          className="exam-protected"
          onCopyCapture={block}
          onCutCapture={block}
          onPasteCapture={block}
          onContextMenuCapture={block}
          onDragStartCapture={block}
        >
          {sections.map((g) => (
            <div key={g.title}>
              {g.title && <h3 style={{ margin: '18px 0 8px' }}>{g.title}</h3>}
              {g.items.map(({ q, no }) => (q.part === 'essay' ? renderEssay(q, `Câu ${no}`) : renderObjective(q, `Câu ${no}`)))}
            </div>
          ))}
        </div>
        <ExamQuestionNav
          groups={navGroups}
          submitting={submitting}
          onSubmit={handleSubmitClick}
          onJump={(id) => document.getElementById(`cau-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
        />
      </div>

      {confirming && !submitting && phase !== 'ended' && (
        <div className="exam-overlay" role="dialog" aria-modal="true" aria-labelledby="nop-bai">
          <div className="exam-dialog">
            <h3 id="nop-bai">Nộp bài?</h3>
            {unfinished > 0 && (
              <p style={{ color: 'var(--danger)' }}>
                Còn {unfinished} câu chưa làm hoặc chưa đủ ý
                {missingEssay > 0 && `, trong đó ${missingEssay} câu tự luận chưa có ảnh bài làm (sẽ bị 0 điểm)`}.
              </p>
            )}
            {flagged.length > 0 && <p>Em đang đánh dấu xem lại {flagged.length} câu.</p>}
            <p>Sau khi nộp không sửa được nữa.</p>
            <div className="exam-dialog-actions">
              <button type="button" className="btn secondary" onClick={() => setConfirming(false)} autoFocus>
                Làm tiếp
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setConfirming(false)
                  submit()
                }}
              >
                Nộp bài
              </button>
            </div>
          </div>
        </div>
      )}

      {needFullscreen && (
        <div className="exam-overlay solid" role="dialog" aria-modal="true">
          <div className="exam-dialog">
            <h3>Đề này yêu cầu làm bài ở chế độ toàn màn hình</h3>
            <p>Đồng hồ vẫn đang chạy: còn {clock}. Bài đã làm được giữ nguyên.</p>
            <button type="button" className="btn" onClick={goFullscreen}>
              ⛶ Vào toàn màn hình và làm bài
            </button>
          </div>
        </div>
      )}

      {awayWarning && phase === 'main' && (
        <div className="exam-overlay" role="alertdialog" aria-modal="true">
          <div className="exam-dialog">
            <h3>Em vừa rời màn hình làm bài</h3>
            <p>
              Hệ thống đã ghi nhận {tabSwitchCount} lần và báo cho cô.
              {rules.maxViolations > 0 &&
                !hasEssay &&
                (tabSwitchCount >= rules.maxViolations
                  ? ' Rời thêm một lần nữa, bài sẽ tự nộp.'
                  : ` Quá ${rules.maxViolations} lần, bài sẽ tự nộp.`)}
            </p>
            <button type="button" className="btn" onClick={() => setAwayWarning(false)}>
              Tiếp tục làm bài
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
