import { Link } from 'react-router-dom'
import { ClassRoom, Exam, Student } from '../types'
import { GATE_LABEL, gateStatus, isOnlineTitle } from '../utils/examCategory'
import { CategoryBadge } from './ExamCategory'

type Target = 'de-thi' | 'hoc-sinh' | 'thong-tin'

/** Tab "Tổng quan": vài con số chính, đề đang/sắp mở và thông tin lớp. */
export default function ClassOverviewTab({
  classRoom,
  students,
  exams,
  onOpenTab,
}: {
  classRoom: ClassRoom
  students: Student[]
  exams: Exam[]
  onOpenTab: (tab: Target) => void
}) {
  const now = Date.now()
  const active = exams
    .filter((e) => gateStatus(e, now) !== 'closed')
    .sort((a, b) => a.open_at.localeCompare(b.open_at))
  const stats: { value: number; label: string; tab: Target }[] = [
    { value: students.length, label: 'Học sinh', tab: 'hoc-sinh' },
    { value: exams.length, label: 'Đề thi', tab: 'de-thi' },
    { value: exams.filter((e) => gateStatus(e, now) === 'open').length, label: 'Đề đang mở', tab: 'de-thi' },
    { value: exams.filter((e) => isOnlineTitle(e.title)).length, label: 'ĐỀ ONLINE', tab: 'de-thi' },
    { value: students.filter((s) => !s.tuition_paid).length, label: 'Em chưa nộp học phí', tab: 'hoc-sinh' },
  ]
  const info = [
    ['Mức học phí', classRoom.tuition_fee],
    ['Lịch học', classRoom.schedule_info],
    ['Thời lượng mỗi buổi', classRoom.study_duration],
  ]

  return (
    <>
      <div className="stat-cards">
        {stats.map((s) => (
          <button key={s.label} type="button" className="stat-card class-stat" onClick={() => onOpenTab(s.tab)}>
            <span className="value">{s.value}</span>
            <span className="label">{s.label}</span>
          </button>
        ))}
      </div>
      <div className="class-overview">
        <section className="card">
          <h3>Đề đang mở và sắp mở</h3>
          {active.length === 0 && <p>Không có đề nào đang mở hoặc sắp mở.</p>}
          <ul className="class-recent">
            {active.map((e) => {
              const st = gateStatus(e, now)
              return (
                <li key={e.id}>
                  <Link to={`/teacher/exams/${e.id}/results`}>Đợt {e.wave_number}: {e.title}</Link>
                  <CategoryBadge exam={e} />
                  <small>
                    <span className={`gate gate-${st}`}>{GATE_LABEL[st]}</span>{' '}
                    {st === 'open' ? 'đóng ' : 'mở '}
                    {new Date(st === 'open' ? e.close_at : e.open_at).toLocaleString('vi-VN')}
                  </small>
                </li>
              )
            })}
          </ul>
        </section>
        <section className="card">
          <h3>Thông tin lớp</h3>
          <dl className="class-info">
            {info.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value || 'Chưa nhập'}</dd>
              </div>
            ))}
          </dl>
          <button type="button" className="btn secondary" onClick={() => onOpenTab('thong-tin')}>
            Sửa thông tin
          </button>
        </section>
      </div>
    </>
  )
}
