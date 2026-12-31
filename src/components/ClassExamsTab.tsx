import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient'
import { Exam, Student } from '../types'
import { CategoryFilter, GATE_LABEL, categoryLabel, categoryOf, gateStatus, isOnlineTitle, matchCategory, plain } from '../utils/examCategory'
import { CategoryBadge, CategoryPills } from './ExamCategory'
import ManageWavesModal from './ManageWavesModal'

const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' })

/** Tab "Đề thi & Đợt thi" của trang lớp. */
export default function ClassExamsTab({ exams, students, onChanged }: { exams: Exam[]; students: Student[]; onChanged: () => void }) {
  const [filter, setFilter] = useState<CategoryFilter>('all')
  const [query, setQuery] = useState('')
  const [managing, setManaging] = useState(false)
  // Trạng thái Đang mở / Đã đóng tự đổi khi tới giờ, không cần tải lại trang
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])

  // Sửa đề xong mà nhóm đang lọc không còn đề nào thì về "Tất cả"
  const activeFilter = exams.some((e) => matchCategory(e, filter)) ? filter : filter === 'tuan' || filter === 'khac' ? 'all' : filter
  const words = plain(query).split(' ').filter(Boolean)
  const shown = exams.filter((e) => {
    if (!matchCategory(e, activeFilter)) return false
    const text = plain(`đợt ${e.wave_number} ${e.title} ${categoryLabel(categoryOf(e))}`)
    return words.every((w) => text.includes(w))
  })

  const online = exams.filter((e) => isOnlineTitle(e.title))
  const recent = [...(online.length ? online : exams)].sort((a, b) => new Date(b.open_at).getTime() - new Date(a.open_at).getTime()).slice(0, 5)

  return (
    <>
      <div className="exam-toolbar">
        <CategoryPills exams={exams} value={activeFilter} onChange={setFilter} />
        <div className="exam-toolbar-row">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm theo tên đề hoặc đợt thi, VD: đợt 5"
            aria-label="Tìm đề thi hoặc đợt thi"
          />
          <button type="button" className="btn secondary" disabled={exams.length === 0} onClick={() => setManaging(true)}>
            Quản lý đợt thi
          </button>
        </div>
      </div>

      <div className="exam-columns">
        <aside className="card" aria-label="Đề mới nhất">
          <h3>{online.length || !exams.length ? 'Đề Online mới nhất' : 'Đề mới nhất'}</h3>
          {recent.length === 0 && <p>Chưa có đề thi.</p>}
          {recent.length > 0 && online.length === 0 && <p>Lớp chưa có đề nào có chữ "Online" trong tên.</p>}
          <ul className="class-recent">
            {recent.map((e) => {
              const st = gateStatus(e, now)
              return (
                <li key={e.id}>
                  <Link to={`/teacher/exams/${e.id}/results`}>{e.title}</Link>
                  <small>
                    <span className={`gate gate-${st}`}>{GATE_LABEL[st]}</span> Đợt {e.wave_number}
                  </small>
                </li>
              )
            })}
          </ul>
        </aside>

        <section className="card exam-main">
          <h3>CÁC ĐỢT THI & ĐỀ THI ONLINE</h3>
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Bảng đề thi">
            <table className="list exam-table">
              <thead>
                <tr>
                  <th>Đợt</th>
                  <th>Tên đề thi</th>
                  <th>Loại đề / Chuyên mục</th>
                  <th>Mở cổng</th>
                  <th>Đóng cổng</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((ex) => {
                  const st = gateStatus(ex, now)
                  return (
                    <tr key={ex.id}>
                      <td>#{ex.wave_number}</td>
                      <td className="exam-name">{ex.title}</td>
                      <td><CategoryBadge exam={ex} /></td>
                      <td>{dateTime(ex.open_at)}</td>
                      <td>{dateTime(ex.close_at)}</td>
                      <td><span className={`gate gate-${st}`}>{GATE_LABEL[st]}</span></td>
                      <td className="exam-actions">
                        <Link to={`/teacher/exams/${ex.id}/results`}>Xem thống kê & kết quả</Link>
                        <Link to={`/teacher/exams/${ex.id}/edit`}>Sửa đề</Link>
                      </td>
                    </tr>
                  )
                })}
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={7} style={{ color: 'var(--muted)' }}>
                      {exams.length === 0 ? 'Chưa có đề thi.' : 'Không có đề nào khớp bộ lọc.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <SubmissionAccordion exams={exams} students={students} />

      {managing && <ManageWavesModal exams={exams} onClose={() => setManaging(false)} onSaved={onChanged} />}
    </>
  )
}

/** Thanh thu gọn: em nào đã nộp / chưa nộp bài của một đề (mặc định là đề mở gần nhất). */
function SubmissionAccordion({ exams, students }: { exams: Exam[]; students: Student[] }) {
  const [picked, setPicked] = useState('')
  const [result, setResult] = useState<{ examId: string; submitted: Map<string, string | null> | null } | null>(null)

  const byOpen = [...exams].sort((a, b) => new Date(b.open_at).getTime() - new Date(a.open_at).getTime())
  const exam =
    exams.find((e) => e.id === picked) ?? byOpen.find((e) => new Date(e.open_at).getTime() <= Date.now()) ?? byOpen[0]
  const examId = exam?.id

  useEffect(() => {
    if (!examId) return
    let alive = true
    supabase
      .from('attempts')
      .select('student_id, submitted_at')
      .eq('exam_id', examId)
      .eq('status', 'submitted')
      .then(({ data, error }) => {
        if (!alive) return
        const rows = (data as { student_id: string; submitted_at: string | null }[]) || []
        setResult({ examId, submitted: error ? null : new Map(rows.map((r) => [r.student_id, r.submitted_at])) })
      })
    return () => {
      alive = false
    }
  }, [examId])

  const loaded = result && result.examId === examId ? result : null
  const submitted = loaded?.submitted
  const doneCount = submitted ? students.filter((s) => submitted.has(s.id)).length : 0

  return (
    <details className="card class-accordion">
      <summary>
        <b>Danh sách học sinh ({students.length})</b> <span className="accordion-hint">Click để mở rộng</span>
        {exam && submitted && (
          <span className="accordion-sum">
            Đợt {exam.wave_number}: <span className="badge correct">{doneCount} đã nộp bài</span>{' '}
            <span className="badge warn">{students.length - doneCount} chưa nộp bài</span>
          </span>
        )}
      </summary>
      {exam && (
        <>
          <label htmlFor="submission-exam">Xem tình trạng nộp bài của đề</label>
          <select id="submission-exam" value={exam.id} onChange={(e) => setPicked(e.target.value)}>
            {byOpen.map((e) => (
              <option key={e.id} value={e.id}>Đợt {e.wave_number}: {e.title}</option>
            ))}
          </select>
        </>
      )}
      {loaded && !submitted && <p style={{ color: 'var(--danger)' }}>Chưa tải được tình trạng nộp bài. Tải lại trang để thử lại.</p>}
      <table className="list">
        <thead>
          <tr><th>Mã học sinh</th><th>Họ và tên</th><th>Bài thi</th></tr>
        </thead>
        <tbody>
          {students.map((s) => {
            const at = submitted?.get(s.id)
            return (
              <tr key={s.id}>
                <td>{s.student_code}</td>
                <td>{s.full_name}</td>
                <td>
                  {!submitted ? '-' : submitted.has(s.id) ? (
                    <><span className="badge correct">Đã nộp</span> {at && dateTime(at)}</>
                  ) : (
                    <span className="badge warn">Chưa nộp</span>
                  )}
                </td>
              </tr>
            )
          })}
          {students.length === 0 && (
            <tr><td colSpan={3} style={{ color: 'var(--muted)' }}>Chưa có học sinh nào.</td></tr>
          )}
        </tbody>
      </table>
    </details>
  )
}
