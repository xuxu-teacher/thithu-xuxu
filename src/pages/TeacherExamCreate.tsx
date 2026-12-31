import { ChangeEvent, FormEvent, useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import PageHeader from '../components/PageHeader'
import { ExamNamingFields, useExamNaming } from '../components/ExamCategory'
import { saveExamCategory } from '../utils/examCategory'
import { v4 as uuid } from 'uuid'
import { supabase } from '../lib/supabaseClient'
import { useAuth } from '../context/AuthContext'
import { parseWordExam, DraftQuestionData } from '../utils/docxParser'
import { fileToImgTag } from '../utils/imagePaste'
import HtmlEditor from '../components/HtmlEditor'
import { MCQOption, QuestionPart, ScoringMethod, TrueFalseOption } from '../types'
import MathRenderer from '../components/MathRenderer'
import ExamPointsSummary from '../components/ExamPointsSummary'
import { DEFAULT_POINTS, hasEssay, pointsByPart } from '../utils/examParts'
import { ACCEPT_EXAM_FILE, ExamFileKind, generateExamPdf, isAcceptedExamFile, uploadExamFile } from '../utils/examPdf'

import ExamSettingsForm from '../components/ExamSettingsForm'
import { DEFAULT_SETTINGS, ExamSettings, saveExamSettings } from '../utils/examSettings'
import { confirmExamOnlyFile } from '../utils/checkExamOnlyFile'

type ExamFormat = 'three_part' | 'four_part'

interface DraftQuestion extends DraftQuestionData {}

function emptyMcq(): MCQOption[] {
  return ['A', 'B', 'C', 'D'].map((k) => ({ key: k, html: '' }))
}
function emptyTF(): TrueFalseOption[] {
  return ['a', 'b', 'c', 'd'].map((k) => ({ key: k, html: '', correct: false }))
}

export default function TeacherExamCreate() {
  const { classId } = useParams()
  const { teacher } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()

  const naming = useExamNaming(classId)
  const title = naming.title.trim()
  const [waveNumber, setWaveNumber] = useState(1)
  const [duration, setDuration] = useState(90)
  const [openAt, setOpenAt] = useState('')
  const [closeAt, setCloseAt] = useState('')
  const [scoringMethod, setScoringMethod] = useState<ScoringMethod>('ministry_partial')
  const [requiresPrev, setRequiresPrev] = useState(true)
  const [questions, setQuestions] = useState<DraftQuestion[]>([])
  const [parsing, setParsing] = useState(false)
  const [parseNotice, setParseNotice] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [previewMode, setPreviewMode] = useState(false)
  const [onlyFlagged, setOnlyFlagged] = useState(false)
  const [scrollToKey, setScrollToKey] = useState<string | null>(null)
  // Hình thức đề: 3 phần (TN THPT, lớp 12) hoặc 4 phần có tự luận (lớp 10, 11)
  const [format, setFormat] = useState<ExamFormat>(
    searchParams.get('format') === 'four_part' ? 'four_part' : 'three_part',
  )
  const [graceMinutes, setGraceMinutes] = useState(10)
  // Tài liệu đính kèm (học sinh tải sau khi nộp bài): Ô 1 File Đề thi, Ô 2 File Lời giải chi tiết (PDF/Word).
  // Ô nào không chọn file thì có thể tự tạo PDF từ câu hỏi khi lưu đề.
  const [attach, setAttach] = useState<Record<ExamFileKind, File | null>>({ source: null, solution: null })
  const [autoGen, setAutoGen] = useState<Record<ExamFileKind, boolean>>({ source: true, solution: true })
  const [attachErr, setAttachErr] = useState<string | null>(null)
  const [saveStep, setSaveStep] = useState<string | null>(null)
  const [settings, setSettings] = useState<ExamSettings>(DEFAULT_SETTINGS)
  const fourPart = format === 'four_part'

  // Lớp khối 10, 11 -> mặc định đề 4 phần (nếu không chỉ định qua link)
  useEffect(() => {
    if (searchParams.get('format')) return
    supabase
      .from('classes')
      .select('grade')
      .eq('id', classId)
      .single()
      .then(({ data }) => {
        const g = String((data as { grade?: string } | null)?.grade || '')
        if (g === '10' || g === '11') setFormat('four_part')
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classId])

  useEffect(() => {
    if (!previewMode && scrollToKey) {
      const el = document.getElementById(`q-edit-${scrollToKey}`)
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
        el.style.boxShadow = '0 0 0 3px var(--accent)'
        setTimeout(() => { el.style.boxShadow = '' }, 1800)
      }
      setScrollToKey(null)
    }
  }, [previewMode, scrollToKey])

  function jumpToEdit(key: string) {
    setScrollToKey(key)
    setPreviewMode(false)
  }

  async function handleUploadWord(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    naming.applyFileName(file.name)
    // File đề gốc là PDF: không tách câu được từ PDF -> giữ làm file đề cho học sinh tải sau khi thi.
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
      setAttach((a) => ({ ...a, source: file }))
      setParseNotice(
        `Đã gắn file PDF "${file.name}" vào Ô 1 · File Đề thi (tự tải lên khi lưu đề). ` +
          'Câu hỏi và đáp án để chấm điểm vẫn cần tải từ file Word (.docx) hoặc soạn thủ công bên dưới.',
      )
      e.target.value = ''
      return
    }
    setParsing(true)
    setParseNotice(null)
    try {
      const result = await parseWordExam(file)
      setQuestions((prev) => [
        ...prev,
        ...result.questions.map((q, i) => ({ ...q, key: uuid(), order_index: prev.length + i + 1 })),
      ])

      const notices: string[] = []
      notices.push(`Đã tách được ${result.questions.length} câu hỏi từ file Word.`)
      const essayCount = result.questions.filter((q) => q.part === 'essay').length
      if (essayCount > 0) {
        setFormat('four_part')
        notices.push(
          `Có ${essayCount} câu tự luận (Phần IV) — đã chuyển sang hình thức đề 4 phần. Kiểm tra điểm từng câu và hướng dẫn chấm của các câu này.`,
        )
      }
      const needReview = result.questions.filter((q) => q.needsReview).length
      if (needReview > 0) {
        notices.push(
          `${needReview} câu được đánh dấu "⚠ Cần rà lại" bên dưới — do chưa xác định chắc chắn đáp án đúng (ví dụ quên gạch chân Ctrl+U trong Word), hoặc do công thức toán có dấu hiệu bị lỗi khi tách từ file (ngoặc \\left/\\right không khớp, hoặc lẫn dấu ngoặc kép sát công thức). Hãy xem lại khung xem trước của từng câu được đánh dấu trước khi lưu đề.`
        )
      }
      if (result.mathTypeDetected && !result.mathTypeServerConfigured) {
        notices.push(
          `File có chứa công thức chèn bằng công cụ MathType (OLE), nhưng hệ thống chưa cấu hình máy chủ chuyển đổi (VITE_MATHTYPE_SERVER_URL) nên các công thức này KHÔNG hiển thị được. Hãy chuyển các công thức đó sang ảnh trong Word rồi tải lại, hoặc gõ trực tiếp bằng LaTeX trong cặp dấu $...$.`
        )
      } else if (result.mathTypeDetected && result.mathTypeServerConfigured) {
        notices.push(`Đã chuyển đổi ${result.mathTypeConvertedCount} công thức MathType sang LaTeX qua máy chủ đã cấu hình.`)
      }
      if (result.equationCount > 0)
        notices.push(
          `Đã đọc ${result.equationCount - result.equationFailed}/${result.equationCount} công thức Equation của Word.` +
            (result.equationFailed > 0 ? ' Hãy xem trước đề và bổ sung các công thức còn thiếu.' : ''),
        )
      setParseNotice(notices.join(' '))
      // Không tự chuyển sang "Xem trước" nữa — vào thẳng chế độ chỉnh sửa
      // (có ô sửa nội dung + dán/chèn ảnh ngay), tránh gây hiểu nhầm là
      // thiếu nút sửa. Bấm "👁 Xem trước toàn bộ đề" khi cần rà công thức.
    } catch (err: any) {
      setParseNotice(`Lỗi khi đọc file Word: ${err.message || err}`)
    } finally {
      setParsing(false)
      e.target.value = ''
    }
  }

  function addManualQuestion() {
    setQuestions((prev) => [
      ...prev,
      {
        key: uuid(),
        order_index: prev.length + 1,
        part: 'mcq',
        content_html: 'Nhập nội dung câu hỏi...',
        options: emptyMcq(),
        correct_answer: 'A',
        explanation_html: '',
        points: 0.25,
        needsReview: false,
      },
    ])
  }

  function addEssayQuestion() {
    setQuestions((prev) => [
      ...prev,
      {
        key: uuid(),
        order_index: prev.length + 1,
        part: 'essay',
        content_html: 'Nhập đề bài tự luận...',
        options: [],
        correct_answer: '',
        explanation_html: '',
        points: 1,
        needsReview: false,
      },
    ])
  }

  function updateQuestion(key: string, patch: Partial<DraftQuestion>) {
    setQuestions((prev) => prev.map((q) => (q.key === key ? { ...q, ...patch } : q)))
  }

  function changePart(key: string, part: QuestionPart) {
    updateQuestion(key, {
      part,
      options: part === 'mcq' ? emptyMcq() : part === 'true_false' ? emptyTF() : [],
      correct_answer: part === 'mcq' ? 'A' : '',
      points: DEFAULT_POINTS[part],
      needsReview: false,
    })
  }

  function removeQuestion(key: string) {
    setQuestions((prev) => prev.filter((q) => q.key !== key))
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const namingProblem = naming.problem()
    if (namingProblem) return setError(namingProblem)
    if (questions.length === 0) return setError('Đề thi cần ít nhất 1 câu hỏi.')
    if (!(new Date(closeAt).getTime() > new Date(openAt).getTime()))
      return setError('Giờ đóng cổng thi phải sau giờ mở cổng thi.')
    const badPoint = questions.findIndex((q) => !(Number(q.points) > 0))
    if (badPoint >= 0) return setError(`Câu ${badPoint + 1} chưa có điểm (điểm phải lớn hơn 0).`)
    if (fourPart && !hasEssay(questions))
      return setError('Đề 4 phần cần ít nhất 1 câu tự luận (Phần IV). Đổi dạng câu thành "Tự luận" hoặc bấm "+ Thêm câu tự luận".')
    const warn: string[] = []
    const total = pointsByPart(questions).total
    if (fourPart && Math.abs(total - 10) > 1e-9) warn.push(`Tổng điểm toàn đề là ${total} (chưa bằng 10).`)
    const noGuide = questions.filter((q) => q.part === 'essay' && !q.explanation_html.replace(/<[^>]*>/g, '').trim()).length
    if (noGuide > 0)
      warn.push(`${noGuide} câu tự luận chưa có lời giải/hướng dẫn chấm — AI vẫn chấm được nhưng kém chính xác hơn.`)
    if (warn.length > 0 && !window.confirm(warn.join('\n') + '\n\nVẫn lưu đề thi?')) return
    setSaving(true)
    try {
      const { data: exam, error: examErr } = await supabase
        .from('exams')
        .insert({
          teacher_id: teacher!.id,
          class_id: classId,
          title,
          wave_number: waveNumber,
          duration_minutes: duration,
          open_at: new Date(openAt).toISOString(),
          close_at: new Date(closeAt).toISOString(),
          scoring_method: scoringMethod,
          requires_previous_wave: requiresPrev,
          ...(hasEssay(questions) ? { essay_grace_minutes: graceMinutes } : {}),
        })
        .select()
        .single()
      if (examErr) throw examErr

      const rows = questions.map((q, i) => ({
        exam_id: exam.id,
        order_index: i + 1,
        part: q.part,
        content_html: q.content_html,
        options: q.part === 'short_answer' || q.part === 'essay' ? null : q.options,
        correct_answer: q.part === 'true_false' || q.part === 'essay' ? null : q.correct_answer,
        explanation_html: q.explanation_html,
        points: q.points,
      }))
      const { error: qErr } = await supabase.from('questions').insert(rows)
      if (qErr) {
        // Không để lại đề rỗng: học sinh không nộp được đề rỗng nên sẽ bị khóa cả đợt thi sau.
        await supabase.from('exams').delete().eq('id', exam.id)
        throw qErr
      }

      // Tài liệu đính kèm: ưu tiên file cô chọn; không có thì tự tạo PDF từ câu hỏi (nếu bật).
      // Lỗi ở bước này KHÔNG làm hỏng đề đã lưu — cô bổ sung được ở trang Sửa đề.
      const attachWarns: string[] = []
      const settingsWarn = await saveExamSettings(exam.id, settings)
      const categoryWarn = await saveExamCategory('exams', exam.id, naming.category, naming.chapter)
      const hasExplanations = questions.some((q) => (q.explanation_html || '').trim() !== '')
      for (const kind of ['source', 'solution'] as ExamFileKind[]) {
        const label = kind === 'source' ? 'đề thi' : 'lời giải chi tiết'
        const f = attach[kind]
        try {
          if (f) {
            setSaveStep(`Đang tải file ${label} lên...`)
            await uploadExamFile(exam.id, teacher!.id, kind, f, { fileName: f.name })
          } else if (autoGen[kind] && (kind === 'source' || hasExplanations)) {
            setSaveStep(`Đề đã lưu. Đang tạo file PDF ${label}...`)
            const blob = await generateExamPdf(title || 'Đề thi', questions, {
              withSolution: kind === 'solution',
              onProgress: (m) => setSaveStep(`Đề đã lưu. PDF ${label}: ${m}`),
            })
            await uploadExamFile(exam.id, teacher!.id, kind, blob, { generated: true })
          }
        } catch (pe: any) {
          attachWarns.push(`Chưa có file ${label}: ` + (pe.message || pe))
        }
      }
      if (attachWarns.length)
        alert('Đề đã lưu. ' + attachWarns.join('\n') + '\nVào "Sửa đề" → mục "Tài liệu đính kèm" để bổ sung.')

      if (settingsWarn) alert('Đề đã lưu. ' + settingsWarn)
      if (categoryWarn) alert('Đề đã lưu. ' + categoryWarn)

      navigate(`/teacher/classes/${classId}`)
    } catch (err: any) {
      setError(err.message || 'Có lỗi xảy ra khi lưu đề thi.')
    } finally {
      setSaving(false)
      setSaveStep(null)
    }
  }

  return (
    <div className="container">
      <PageHeader
        back={[{ to: '/teacher/dashboard', label: 'Bảng điều khiển' }, { to: `/teacher/classes/${classId}`, label: 'Về lớp' }]}
        title="Tạo đề từ file Word"
        actions={
          questions.length > 0 && (
          <button type="button" className="btn accent" onClick={() => setPreviewMode((v) => !v)}>
            {previewMode ? '✏️ Quay lại chỉnh sửa' : '👁 Xem trước toàn bộ đề'}
          </button>
        )
        }
      />

      {previewMode ? (
        <div className="card">
          <h2>Xem trước toàn bộ đề — kiểm tra công thức có hiển thị đúng không</h2>
          <p style={{ fontSize: 12.5 }}>
            Đây là cách đề sẽ hiển thị cho học sinh. Rà từng câu xem công thức toán, hình ảnh có đúng không trước
            khi lưu. Câu nào có nhãn "⚠ Cần rà lại" bên dưới thì đặc biệt lưu ý.
          </p>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input
              type="checkbox"
              style={{ width: 'auto', marginBottom: 0 }}
              checked={onlyFlagged}
              onChange={(e) => setOnlyFlagged(e.target.checked)}
            />
            Chỉ hiện các câu "⚠ Cần rà lại" ({questions.filter((q) => q.needsReview).length} câu) — để kiểm tra
            nhanh từng câu lỗi thay vì lướt qua cả đề
          </label>
          {questions
            .filter((q) => !onlyFlagged || q.needsReview)
            .map((q) => {
              const idx = questions.indexOf(q)
              return (
            <div className="question-block" key={q.key}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <b>Câu {idx + 1}</b>
                <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <span className="badge">{q.points} điểm</span>
                  {q.needsReview && <span className="badge warn">⚠ Cần rà lại</span>}
                  <button type="button" className="btn secondary" style={{ padding: '4px 12px', fontSize: 12.5 }} onClick={() => jumpToEdit(q.key)}>
                    ✏️ Sửa câu này
                  </button>
                </span>
              </div>
              <MathRenderer light html={q.content_html} block />
              {q.part === 'mcq' && (
                <div>
                  {(q.options as MCQOption[]).map((opt) => (
                    <div className="tf-row" key={opt.key}>
                      <b style={{ color: opt.key === q.correct_answer ? 'var(--success)' : undefined }}>{opt.key}.</b>
                      <MathRenderer light html={opt.html} />
                      {opt.key === q.correct_answer && <span className="badge correct" style={{ marginLeft: 'auto' }}>Đáp án đúng</span>}
                    </div>
                  ))}
                </div>
              )}
              {q.part === 'true_false' && (
                <div>
                  {(q.options as TrueFalseOption[]).map((opt) => (
                    <div className="tf-row" key={opt.key}>
                      <b>{opt.key})</b>
                      <MathRenderer light html={opt.html} />
                      <span className={`badge ${opt.correct ? 'correct' : 'wrong'}`} style={{ marginLeft: 'auto' }}>
                        {opt.correct ? 'Đúng' : 'Sai'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {q.part === 'short_answer' && (
                <p>Đáp án đúng: <b>{q.correct_answer || '(chưa nhập)'}</b></p>
              )}
              {q.part === 'essay' && (
                <p style={{ fontSize: 13 }}>✍️ Tự luận — học sinh làm ra giấy, chụp ảnh tải lên; AI chấm theo hướng dẫn chấm bên dưới.</p>
              )}
              {q.explanation_html && (
                <div className="explanation">
                  <b>{q.part === 'essay' ? 'Lời giải / Hướng dẫn chấm:' : 'Lời giải:'}</b>
                  <MathRenderer light html={q.explanation_html} />
                </div>
              )}
            </div>
              )
            })}
        </div>
      ) : (
      <form onSubmit={handleSave}>
        <div className="card">
          <h2>1. Thiết lập đợt thi</h2>
          <label>Hình thức đề</label>
          <select value={format} onChange={(e) => setFormat(e.target.value as ExamFormat)}>
            <option value="three_part">Đề 3 phần — trắc nghiệm theo cấu trúc thi TN THPT (lớp 12)</option>
            <option value="four_part">Đề 4 phần có tự luận — khối 10, 11 (Phần IV: học sinh tải ảnh bài làm, AI chấm)</option>
          </select>
          {fourPart && (
            <div className="explanation" style={{ marginTop: -4 }}>
              Cấu trúc khuyến nghị (10 điểm): <b>Phần I</b> 12 câu × 0,25 = 3đ · <b>Phần II</b> 2 câu × 1đ = 2đ ·{' '}
              <b>Phần III</b> 4 câu × 0,5 = 2đ · <b>Phần IV</b> tự luận 3đ (điểm từng câu do cô nhập). Hết giờ làm bài,
              phần trắc nghiệm tự khóa; học sinh có thêm thời gian bên dưới chỉ để chụp/tải ảnh bài tự luận rồi nộp.
              Nộp xong AI chấm Phần IV, chỉ lỗi sai và cộng vào tổng điểm ngay (ghi rõ là điểm do AI chấm, cô sửa
              được ở trang "Chấm tự luận").
              <label style={{ marginTop: 10 }}>Thời gian cộng thêm để tải ảnh bài tự luận (phút)</label>
              <input
                type="number"
                min={0}
                max={60}
                value={graceMinutes}
                onChange={(e) => setGraceMinutes(Math.max(0, Math.min(60, Number(e.target.value) || 0)))}
              />
            </div>
          )}

          <ExamNamingFields naming={naming} />

          <div style={{ display: 'flex', gap: 12 }}>
            <div style={{ flex: 1 }}>
              <label>Đợt thi số</label>
              <input type="number" min={1} value={waveNumber} onChange={(e) => setWaveNumber(Number(e.target.value))} required />
            </div>
            <div style={{ flex: 1 }}>
              <label>Thời lượng (phút)</label>
              <input type="number" min={1} value={duration} onChange={(e) => setDuration(Number(e.target.value))} required />
            </div>
          </div>

          <div style={{ display: 'flex', gap: 12 }}>
            <div style={{ flex: 1 }}>
              <label>Giờ mở cổng thi</label>
              <input type="datetime-local" value={openAt} onChange={(e) => setOpenAt(e.target.value)} required />
            </div>
            <div style={{ flex: 1 }}>
              <label>Giờ đóng cổng thi</label>
              <input type="datetime-local" value={closeAt} onChange={(e) => setCloseAt(e.target.value)} required />
            </div>
          </div>

          <label>Cách tính điểm câu Đúng/Sai (4 ý)</label>
          <select value={scoringMethod} onChange={(e) => setScoringMethod(e.target.value as ScoringMethod)}>
            <option value="ministry_partial">Theo Bộ GDĐT: đúng 1 ý=0.1đ, 2 ý=0.25đ, 3 ý=0.5đ, 4 ý=1đ</option>
            <option value="equal_split">Chia đều: điểm câu × (số ý đúng / 4)</option>
          </select>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input
              type="checkbox"
              style={{ width: 'auto', marginBottom: 0 }}
              checked={requiresPrev}
              onChange={(e) => setRequiresPrev(e.target.checked)}
            />
            Yêu cầu học sinh phải hoàn thành đợt thi trước (đợt #{waveNumber - 1}) mới được thi đợt này.
          </label>
        </div>

        <ExamSettingsForm value={settings} onChange={setSettings} hasEssay={fourPart} />

        <div className="card">
          <h2>2. Tải đề thi từ file Word</h2>
          <p style={{ fontSize: 13 }}>
            Hệ thống tự tách <b>PHẦN 1 (trắc nghiệm)</b>, <b>PHẦN 2 (đúng/sai)</b>, <b>PHẦN 3 (trả lời ngắn)</b> theo
            tiêu đề trong file, và tự nhận đáp án đúng nếu bạn <b>gạch chân (Ctrl+U)</b> đáp án/ý đúng ngay trong
            Word — không cần soạn lại trên web. Câu trả lời ngắn tự nhận qua dòng "Đáp án: ...". Nhận công thức
            MathType, Equation của Word, LaTeX (đặt trong <code>$...$</code>) và hình ảnh. Xem README mục 8
            về cách xử lý công thức MathType.
          </p>
          {fourPart && (
            <p style={{ fontSize: 13 }}>
              <b>PHẦN IV (tự luận)</b>: đặt tiêu đề "PHẦN IV. Tự luận", mỗi câu bắt đầu bằng "Câu 1 (1,0 điểm). ..." (hệ
              thống tự đọc điểm trong ngoặc). Ngay dưới mỗi câu ghi dòng <b>"Lời giải"</b> hoặc <b>"Hướng dẫn chấm"</b>{' '}
              rồi trình bày lời giải kèm điểm từng bước (VD: "Tính đúng Δ = 1: 0,25đ") — AI dựa vào đó để chấm.
            </p>
          )}
          <input type="file" accept=".docx,.pdf,application/pdf" onChange={handleUploadWord} />
          {parsing && <p>Đang xử lý file...</p>}
          {parseNotice && <div className="explanation">{parseNotice}</div>}
          <div className="explanation" style={{ marginTop: 8 }}>
            <b>Tài liệu đính kèm cho học sinh (tải được khi đề mở đáp án):</b>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
              {(['source', 'solution'] as ExamFileKind[]).map((kind) => {
                const f = attach[kind]
                const label = kind === 'source' ? 'Ô 1 · File chỉ đề (không đáp án)' : 'Ô 2 · File Lời giải chi tiết'
                return (
                  <div key={kind} style={{ flex: '1 1 260px', border: '1px solid var(--border, var(--border))', borderRadius: 8, padding: 8 }}>
                    <div style={{ fontWeight: 700 }}>{kind === 'source' ? '📄' : '📘'} {label} (PDF/Word)</div>
                    {f ? (
                      <div style={{ fontSize: 13 }}>
                        Đã chọn <b>{f.name}</b>{' '}
                        <button
                          type="button"
                          className="btn secondary"
                          style={{ padding: '2px 10px', fontSize: 12 }}
                          onClick={() => setAttach((a) => ({ ...a, [kind]: null }))}
                        >
                          Bỏ
                        </button>
                      </div>
                    ) : (
                      <>
                        <input
                          type="file"
                          accept={ACCEPT_EXAM_FILE}
                          onChange={async (e) => {
                            const file = e.target.files?.[0]
                            e.target.value = ''
                            if (!file) return
                            if (!isAcceptedExamFile(file)) return setAttachErr('Chỉ nhận file .pdf, .docx hoặc .doc')
                            setAttachErr(null)
                            if (kind === 'source' && !(await confirmExamOnlyFile(file))) return
                            setAttach((a) => ({ ...a, [kind]: file }))
                          }}
                        />
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0, fontSize: 13 }}>
                          <input
                            type="checkbox"
                            style={{ width: 'auto', marginBottom: 0 }}
                            checked={autoGen[kind]}
                            onChange={(e) => setAutoGen((g) => ({ ...g, [kind]: e.target.checked }))}
                          />
                          {kind === 'source'
                            ? 'Không có file: tự tạo PDF đề từ câu hỏi (không đáp án)'
                            : 'Không có file: tự tạo PDF lời giải từ câu hỏi (nếu đề có lời giải)'}
                        </label>
                      </>
                    )}
                  </div>
                )
              })}
            </div>
            {attachErr && <div style={{ fontSize: 12.5, color: 'var(--danger)' }}>{attachErr}</div>}
            <div style={{ fontSize: 12, color: 'var(--muted)' }}>
              Chọn file .pdf ở ô tải đề phía trên sẽ tự gắn vào Ô 1. Lưu ý: file Word dùng để tách câu thường có cả đáp án —
              đừng gắn nó vào Ô 1.
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn secondary" onClick={addManualQuestion}>
              + Thêm câu hỏi thủ công
            </button>
            {fourPart && (
              <button type="button" className="btn secondary" onClick={addEssayQuestion}>
                + Thêm câu tự luận (Phần IV)
              </button>
            )}
          </div>
        </div>

        <ExamPointsSummary questions={questions} fourPart={fourPart} />

        <div className="card">
          <h2>3. Biên soạn câu hỏi ({questions.length})</h2>
          {questions.map((q) => (
            <div className="question-block" id={`q-edit-${q.key}`} key={q.key}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <b>Câu {q.order_index}</b>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  {q.needsReview && <span className="badge warn">⚠ Cần rà lại</span>}
                  <button type="button" className="btn danger" onClick={() => removeQuestion(q.key)}>
                    Xóa
                  </button>
                </div>
              </div>

              <label>Nội dung câu hỏi (HTML — có thể chỉnh sửa trực tiếp)</label>
              <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: -8 }}>
                💡 Đề bị lỗi công thức/hình vẽ? Dán trực tiếp ảnh (Ctrl+V, ví dụ ảnh chụp màn hình công thức
                đúng) vào ô bên dưới, hoặc bấm "📷 Chèn ảnh" để chọn file. Ảnh hiện
                trong ô là nhãn <b>[[Ảnh 1]]</b>: cắt/dán nhãn để đổi chỗ, xóa nhãn để bỏ ảnh.
              </p>
              <HtmlEditor
                rows={4}
                value={q.content_html}
                onChange={(html) => updateQuestion(q.key, { content_html: html })}
              />
              <label className="btn secondary" style={{ display: 'inline-flex', cursor: 'pointer', marginBottom: 12 }}>
                📷 Chèn ảnh vào câu hỏi
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={async (e) => {
                    const file = e.target.files?.[0]
                    if (!file) return
                    const img = await fileToImgTag(file)
                    updateQuestion(q.key, { content_html: q.content_html + img })
                    e.target.value = ''
                  }}
                />
              </label>
              <div className="card" style={{ background: 'var(--soft)' }}>
                <MathRenderer light html={q.content_html} block />
              </div>

              <label>Dạng câu hỏi</label>
              <select value={q.part} onChange={(e) => changePart(q.key, e.target.value as QuestionPart)}>
                <option value="mcq">Trắc nghiệm 4 đáp án</option>
                <option value="true_false">Đúng / Sai (4 ý)</option>
                <option value="short_answer">Trả lời ngắn</option>
                <option value="essay">Tự luận (học sinh tải ảnh bài làm)</option>
              </select>

              <label>Điểm câu này</label>
              <input type="number" step={0.05} min={0} value={q.points} onChange={(e) => updateQuestion(q.key, { points: Number(e.target.value) })} />

              {q.part === 'mcq' && (
                <>
                  {(q.options as MCQOption[]).map((opt, idx) => (
                    <div key={opt.key} className="tf-row">
                      <b>{opt.key}.</b>
                      <input
                        style={{ marginBottom: 0 }}
                        value={opt.html}
                        placeholder={`Nội dung đáp án ${opt.key}`}
                        onChange={(e) => {
                          const next = [...(q.options as MCQOption[])]
                          next[idx] = { ...next[idx], html: e.target.value }
                          updateQuestion(q.key, { options: next })
                        }}
                      />
                    </div>
                  ))}
                  <label>Đáp án đúng</label>
                  <select value={q.correct_answer} onChange={(e) => updateQuestion(q.key, { correct_answer: e.target.value, needsReview: false })}>
                    {['A', 'B', 'C', 'D'].map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </>
              )}

              {q.part === 'true_false' && (
                <>
                  {(q.options as TrueFalseOption[]).map((opt, idx) => (
                    <div key={opt.key} className="tf-row">
                      <b>{opt.key})</b>
                      <input
                        style={{ flex: 1, marginBottom: 0 }}
                        value={opt.html}
                        placeholder={`Nội dung ý ${opt.key}`}
                        onChange={(e) => {
                          const next = [...(q.options as TrueFalseOption[])]
                          next[idx] = { ...next[idx], html: e.target.value }
                          updateQuestion(q.key, { options: next })
                        }}
                      />
                      <label style={{ margin: 0, display: 'flex', gap: 4, alignItems: 'center' }}>
                        <input
                          type="checkbox"
                          style={{ width: 'auto', marginBottom: 0 }}
                          checked={opt.correct}
                          onChange={(e) => {
                            const next = [...(q.options as TrueFalseOption[])]
                            next[idx] = { ...next[idx], correct: e.target.checked }
                            updateQuestion(q.key, { options: next, needsReview: false })
                          }}
                        />
                        Đúng
                      </label>
                    </div>
                  ))}
                </>
              )}

              {q.part === 'short_answer' && (
                <>
                  <label>Đáp án đúng</label>
                  <input value={q.correct_answer} onChange={(e) => updateQuestion(q.key, { correct_answer: e.target.value, needsReview: false })} />
                </>
              )}

              <label>
                {q.part === 'essay'
                  ? 'Lời giải + hướng dẫn chấm (ghi điểm từng bước — AI chấm theo phần này; học sinh xem sau khi nộp)'
                  : 'Lời giải chi tiết (hiển thị cho học sinh sau khi nộp bài)'}
              </label>
              <HtmlEditor
                rows={3}
                value={q.explanation_html}
                onChange={(html) => updateQuestion(q.key, { explanation_html: html })}
              />
              <label className="btn secondary" style={{ display: 'inline-flex', cursor: 'pointer' }}>
                📷 Chèn ảnh vào lời giải
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={async (e) => {
                    const file = e.target.files?.[0]
                    if (!file) return
                    const img = await fileToImgTag(file)
                    updateQuestion(q.key, { explanation_html: q.explanation_html + img })
                    e.target.value = ''
                  }}
                />
              </label>
            </div>
          ))}
        </div>

        {error && <p style={{ color: 'var(--danger)' }}>{error}</p>}
        <button className="btn" type="submit" disabled={saving}>
          {saving ? saveStep || 'Đang lưu...' : 'Lưu đề thi'}
        </button>
      </form>
      )}
    </div>
  )
}
