import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { HomeExam, HomeProgress, PublicInfo, fetchStudentHome } from '../utils/studentHome'
import { ExamFileUrls } from '../utils/examFilesApi'
import ExamFileButtons from '../components/ExamFileButtons'
import { CategoryBadge, CategoryPills } from '../components/ExamCategory'
import { CategoryFilter, categoryFilters, matchCategory } from '../utils/examCategory'
import Icon from '../components/Icon'
import { greeting } from '../utils/greeting'
import '../dashboard.css'

function stabilityLabel(stdDev: number): { text: string; cls: string } {
  if (stdDev <= 0.5) return { text: 'Rất ổn định', cls: 'correct' }
  if (stdDev <= 1.2) return { text: 'Khá ổn định', cls: '' }
  return { text: 'Có biến động', cls: 'warn' }
}

export default function StudentDashboard() {
  const { student } = useAuth()
  const [rows, setRows] = useState<HomeExam[]>([])
  const [progress, setProgress] = useState<HomeProgress[]>([])
  const [tuitionPaid, setTuitionPaid] = useState<boolean | null>(null)
  // File đính kèm của các đề ĐÃ nộp (máy chủ lọc; đề cũ chưa có file vẫn có mặt với URL = null)
  const [filesByExam, setFilesByExam] = useState<Record<string, ExamFileUrls>>({})
  const [filesErr, setFilesErr] = useState<string | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [publicInfo, setPublicInfo] = useState<PublicInfo | null>(null)

  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading')
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let alive = true
    setState('loading')
    fetchStudentHome(student!.id, student!.class_id).then(({ home, error }) => {
      if (!alive) return
      if (!home) {
        setLoadErr(error)
        setState('error')
        return
      }
      setRows(home.exams)
      setProgress(home.progress)
      setFilesByExam(home.files)
      setFilesErr(home.filesError ? 'Chưa lấy được file đính kèm (' + home.filesError + ').' : null)
      setTuitionPaid(home.tuitionPaid)
      setPublicInfo(home.publicInfo)
      setState('ok')
    })
    return () => {
      alive = false
    }
  }, [student, reloadKey])

  const [filter, setFilter] = useState<CategoryFilter>('all')

  const now = Date.now()

  const scale10 = progress.filter((p) => p.max_points > 0).map((p) => Math.round((p.score / p.max_points) * 100) / 10)
  const avg10 = scale10.length ? Math.round((scale10.reduce((a, b) => a + b, 0) / scale10.length) * 10) / 10 : 0
  const max10 = scale10.length ? Math.max(...scale10) : 0
  const variance = scale10.length ? scale10.reduce((s, v) => s + (v - avg10) ** 2, 0) / scale10.length : 0
  const stdDev = Math.round(Math.sqrt(variance) * 100) / 100
  const stability = stabilityLabel(stdDev)

  // Đã thi = trạng thái bài 'submitted' HOẶC máy chủ xác nhận đã nộp (có trong list_submitted_exam_files)
  const isDone = (r: HomeExam) => r.attempt_status === 'submitted' || !!filesByExam[r.exam_id]
  const openAt = (r: HomeExam) => new Date(r.open_at).getTime()
  const closeAt = (r: HomeExam) => new Date(r.close_at).getTime()
  const isOpenNow = (r: HomeExam) => r.eligible && now >= openAt(r) && now <= closeAt(r)
  const shown = rows.filter((r) => matchCategory(r, filter))
  const done = shown.filter(isDone)
  const todo = shown.filter((r) => !isDone(r))
  // Đề đang mở lên đầu; còn lại giữ thứ tự đợt thi
  const todoSorted = [...todo.filter(isOpenNow), ...todo.filter((r) => !isOpenNow(r))]

  const meta = (r: HomeExam) => (
    <p className="exam-meta">
      {r.duration_minutes} phút. Mở {new Date(r.open_at).toLocaleString('vi-VN')}, đóng {new Date(r.close_at).toLocaleString('vi-VN')}
    </p>
  )

  function renderTodo(r: HomeExam) {
    const take = `/student/exams/${r.exam_id}/take`
    const name = `Đợt ${r.wave_number}: ${r.title}`
    if (isOpenNow(r))
      return (
        <article key={r.exam_id} className="exam-card is-open">
          <CategoryBadge exam={r} />
          <h3>{name}</h3>
          {meta(r)}
          <Link to={take} state={{ title: r.title }} className="btn">
            {r.attempt_status === 'in_progress' ? 'Làm tiếp →' : 'Làm bài ngay →'}
          </Link>
        </article>
      )
    // Đã đóng cổng thi nhưng chưa nộp bài: vẫn cho làm bù để mở khóa đợt thi tiếp theo.
    const missed = r.eligible && now > closeAt(r)
    return (
      <article key={r.exam_id} className={`exam-card ${missed ? 'is-missed' : ''}`}>
        <CategoryBadge exam={r} />
        <h3>{name}</h3>
        {meta(r)}
        <div className="exam-card-actions">
          {missed ? (
            <>
              <span className="badge wrong">Đã đóng cổng, chưa nộp bài</span>
              <Link to={take} state={{ title: r.title }} className="btn">Làm bù đề này</Link>
            </>
          ) : r.eligible ? (
            <span className="badge">Chưa mở cổng thi</span>
          ) : (
            <span className="badge wrong">Cần hoàn thành đợt trước mới được thi</span>
          )}
        </div>
      </article>
    )
  }

  function renderDone(r: HomeExam) {
    const f: ExamFileUrls = filesByExam[r.exam_id] || { source: null, solution: null }
    const opened = f.opened ?? now >= closeAt(r)
    return (
      <article key={r.exam_id} className="exam-card">
        <CategoryBadge exam={r} />
        <h3>Đợt {r.wave_number}: {r.title}</h3>
        {meta(r)}
        <div className="exam-card-actions" style={{ marginBottom: 12 }}>
          <span className="badge correct">Đã nộp</span>
          <Link to={`/student/exams/${r.exam_id}/result`}>{opened ? 'Xem lại bài & lời giải →' : 'Xem giờ mở điểm và đáp án →'}</Link>
        </div>
        <ExamFileButtons
          compact
          title={`Dot ${r.wave_number} - ${r.title}`}
          sourceUrl={f.source}
          solutionUrl={f.solution}
          solutionNote={opened ? undefined : 'Mở sau khi đóng cổng thi'}
          error={filesErr}
        />
      </article>
    )
  }

  return (
    <div className="td">
      <main className="td-main">
        <div className="td-hello">
          <div>
            <p>
              {greeting()}, {student!.full_name}. Lớp <b>{student!.class_code}</b>
            </p>
            <h1>Hôm nay em cần làm gì?</h1>
          </div>
        </div>

        <h2 className="td-heading">Bài thi cần làm</h2>
        {/* Chỉ một chuyên mục thì không cần lọc */}
        {categoryFilters(rows, true).length > 2 && (
          <div style={{ marginBottom: 14 }}>
            <CategoryPills exams={rows} value={filter} onChange={setFilter} hideEmpty />
          </div>
        )}
        {state === 'loading' && rows.length === 0 && <p>Đang tải danh sách đợt thi...</p>}
        {state === 'error' && (
          <div className="exam-card">
            <p style={{ color: 'var(--danger)', marginBottom: 12 }}>{loadErr}</p>
            <button className="btn" onClick={() => setReloadKey((k) => k + 1)}>
              Thử lại
            </button>
          </div>
        )}
        {state === 'ok' && todo.length === 0 && (
          <div className="exam-card">
            <p>{rows.length === 0 ? 'Chưa có đợt thi nào.' : filter !== 'all' ? 'Không còn bài nào cần làm trong chuyên mục này.' : 'Em đã hoàn thành tất cả các đợt thi hiện có.'}</p>
          </div>
        )}
        {todoSorted.map(renderTodo)}

        <h2 className="td-heading">Bài giảng và ôn tập</h2>
        <div className="td-tools">
          <Link to="/student/lessons">
            <Icon name="play" size={24} />
            <span><b>Bài giảng</b><small>Theo từng chương</small></span>
          </Link>
          <Link to="/student/practice">
            <Icon name="file" size={24} />
            <span><b>Đề thi thử</b><small>Luyện bao nhiêu lần cũng được</small></span>
          </Link>
          <Link to="/student/disclosure">
            <Icon name="folder" size={24} />
            <span><b>Thông tin dạy thêm</b><small>Kê khai của giáo viên</small></span>
          </Link>
          <Link to="/student/tuition-application">
            <Icon name="text" size={24} />
            <span><b>Đơn xin học thêm</b><small>Điền và gửi cho cô</small></span>
          </Link>
        </div>

        {done.length > 0 && (
          <>
            <h2 className="td-heading">Bài đã nộp ({done.length}/{shown.length})</h2>
            {done.map(renderDone)}
          </>
        )}
      </main>

      <aside className="td-side" aria-label="Thông tin học sinh">
        <div className="td-class">
          <h3>{student!.full_name}</h3>
          <dl>
            <div><dt>Lớp</dt><dd>{student!.class_code}</dd></div>
            <div><dt>Mã học sinh</dt><dd>{student!.student_code}</dd></div>
          </dl>
          {tuitionPaid !== null && (
            <p style={{ margin: 0 }}>
              Học phí: <span className={`badge ${tuitionPaid ? 'correct' : 'warn'}`}>{tuitionPaid ? 'Đã nộp' : 'Chưa nộp'}</span>
              {!tuitionPaid && <small style={{ display: 'block', marginTop: 4 }}>Liên hệ giáo viên nếu có thắc mắc.</small>}
            </p>
          )}
        </div>

        {publicInfo && (publicInfo.tuition_fee || publicInfo.schedule_info || publicInfo.study_duration) && (
          <div className="td-class" style={{ marginTop: 14 }}>
            <h3>Thông tin lớp học</h3>
            {publicInfo.tuition_fee && <p style={{ margin: '6px 0 0' }}>Mức học phí: <b>{publicInfo.tuition_fee}</b></p>}
            {publicInfo.schedule_info && <p style={{ margin: '6px 0 0' }}>Lịch học: <b>{publicInfo.schedule_info}</b></p>}
            {publicInfo.study_duration && <p style={{ margin: '6px 0 0' }}>Thời gian học: <b>{publicInfo.study_duration}</b></p>}
          </div>
        )}

        {scale10.length > 0 && (
          <>
            <h2 className="td-side-title">Điểm số gần đây</h2>
            <div className="stat-cards">
              <div className="stat-card"><div className="value">{avg10}</div><div className="label">Trung bình</div></div>
              <div className="stat-card"><div className="value">{max10}</div><div className="label">Cao nhất</div></div>
              <div className="stat-card"><div className="value">{scale10.length}</div><div className="label">Đợt đã thi</div></div>
              <div className="stat-card">
                <span className={`badge ${stability.cls}`}>{stability.text}</span>
                <div className="label">Lệch ±{stdDev}</div>
              </div>
            </div>
            <div className="td-class" style={{ marginBottom: 14 }}>
              <div className="bar-chart">
                {progress.map((p, i) => (
                  <div className="bar-col" key={p.exam_id}>
                    <div className="bar-count">{scale10[i]}</div>
                    <div className="bar" style={{ height: `${(scale10[i] / 10) * 100}%` }} />
                    <div className="bar-label">Đợt {p.wave_number}</div>
                  </div>
                ))}
              </div>
              <p style={{ margin: '10px 0 0', fontSize: 12.5 }}>Điểm thang 10 của từng đợt. Độ lệch càng nhỏ, kết quả càng ổn định.</p>
            </div>
            <ul>
              {progress
                .map((p, i) => ({ p, score10: scale10[i] }))
                .reverse()
                .slice(0, 5)
                .map(({ p, score10 }) => (
                  <li key={p.exam_id} className="td-class">
                    <Link to={`/student/exams/${p.exam_id}/result`} className="score-row">
                      <span>
                        <h3>{p.title}</h3>
                        <small>Đợt {p.wave_number}</small>
                      </span>
                      <strong>{score10}</strong>
                    </Link>
                  </li>
                ))}
            </ul>
          </>
        )}
      </aside>
    </div>
  )
}
