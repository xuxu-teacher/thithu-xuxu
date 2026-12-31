import { FormEvent, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient'
import { useAuth } from '../context/AuthContext'
import { ClassRoom } from '../types'
import Icon from '../components/Icon'
import DashboardSearch from '../components/DashboardSearch'
import Modal from '../components/Modal'
import { TEACHER_TOOLS } from '../utils/teacherTools'
import { greeting } from '../utils/greeting'
import '../dashboard.css'

type Dialog = 'create' | 'tools' | 'exam' | 'report' | null

/** Tờ đề và bút chì */
function ExamArt() {
  return (
    <svg className="td-art" viewBox="0 0 150 140" aria-hidden="true">
      <rect x="44" y="14" width="82" height="108" rx="8" fill="#DCECF2" transform="rotate(7 85 68)" />
      <rect x="32" y="16" width="82" height="108" rx="8" fill="#fff" />
      <path d="M44 34h40" stroke="#0E455B" strokeWidth="5" strokeLinecap="round" />
      {[54, 74, 94].map((y, i) => (
        <g key={y}>
          <circle cx="49" cy={y} r="5" fill={i === 1 ? '#F7B519' : 'none'} stroke={i === 1 ? '#F7B519' : '#9DB8C4'} strokeWidth="2" />
          <path d={`M62 ${y}h${[38, 30, 34][i]}`} stroke="#C5D6DE" strokeWidth="4" strokeLinecap="round" />
        </g>
      ))}
      <g transform="translate(112 62) rotate(28)">
        <path d="M-8 0h16v48l-8 16-8-16z" fill="#F7B519" />
        <path d="M-8 48h16l-8 16z" fill="#FFE9BC" />
        <path d="m-3 58 3 6 3-6z" fill="#0F2C3D" />
        <path d="M-8 0h16v-8a4 4 0 0 0-4-4h-8a4 4 0 0 0-4 4z" fill="#EF8F7A" />
        <path d="M0 2v44" stroke="#D99A0B" strokeWidth="2" />
      </g>
    </svg>
  )
}

/** Bảng lớp và hai học sinh */
function ClassArt() {
  return (
    <svg className="td-art" viewBox="0 0 150 140" aria-hidden="true">
      <rect x="22" y="18" width="110" height="70" rx="8" fill="#0E455B" />
      <path d="M40 74V34M34 68h54" stroke="#DCECF2" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M44 36q17 56 36 0" fill="none" stroke="#F7B519" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M98 40h20M98 52h14" stroke="#DCECF2" strokeWidth="3.5" strokeLinecap="round" />
      <circle cx="52" cy="98" r="13" fill="#FFE0C2" />
      <path d="M39 97a13 13 0 0 1 26 0q-13-9-26 0z" fill="#3B2A20" />
      <path d="M30 134a22 22 0 0 1 44 0z" fill="#fff" />
      <circle cx="102" cy="98" r="13" fill="#FFE0C2" />
      <path d="M88 104V95a14 14 0 0 1 28 0v9q-4-12-14-13-10 1-14 13z" fill="#3B2A20" />
      <path d="M80 134a22 22 0 0 1 44 0z" fill="#F7B519" />
    </svg>
  )
}

export default function TeacherDashboard() {
  const { teacher } = useAuth()
  const [classes, setClasses] = useState<ClassRoom[]>([])
  const [loading, setLoading] = useState(true)
  const [className, setClassName] = useState('')
  const [classCode, setClassCode] = useState('')
  const [grade, setGrade] = useState('10')
  const [error, setError] = useState<string | null>(null)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [copied, setCopied] = useState<string | null>(null)

  async function loadClasses() {
    const { data } = await supabase
      .from('classes')
      .select('*')
      .eq('teacher_id', teacher!.id)
      .order('created_at', { ascending: false })
    setClasses((data as ClassRoom[]) || [])
    setLoading(false)
  }

  useEffect(() => {
    loadClasses()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleCreateClass(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const { error } = await supabase
      .from('classes')
      .insert({ teacher_id: teacher!.id, class_name: className, class_code: classCode, grade })
    if (error) return setError(error.message)
    setClassName('')
    setClassCode('')
    setDialog(null)
    loadClasses()
  }

  async function copyCode(c: ClassRoom) {
    try {
      await navigator.clipboard.writeText(c.class_code)
    } catch {
      return window.prompt('Sao chép mã lớp:', c.class_code)
    }
    setCopied(c.id)
    setTimeout(() => setCopied((id) => (id === c.id ? null : id)), 1500)
  }

  async function handleDeleteClass(id: string, name: string) {
    if (
      !window.confirm(
        `Xóa vĩnh viễn lớp "${name}"? Toàn bộ học sinh, đề thi, kết quả thi và bài giảng liên quan tới lớp này sẽ bị xóa theo. Hành động KHÔNG thể hoàn tác.`
      )
    )
      return
    const { error } = await supabase.from('classes').delete().eq('id', id)
    if (error) { alert('Lỗi khi xóa: ' + error.message); return }
    loadClasses()
  }

  return (
    <div className="td">
      <main className="td-main">
        <div className="td-hello">
          <div>
            <p>{greeting()}, {teacher!.full_name}</p>
            <h1>Hôm nay cô cần làm gì?</h1>
          </div>
          {/* Đồ thị parabol, đường tròn, tam giác vuông */}
          <svg className="td-geo" viewBox="0 0 210 90" aria-hidden="true">
            <g fill="none" stroke="#F7B519" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8 78h62M39 84V8M16 20q23 104 46 0" />
              <circle cx="110" cy="46" r="27" />
              <path d="m110 46 19-19M150 74h50L150 16zM150 64h10v10" />
            </g>
            <circle cx="110" cy="46" r="4" fill="#F7B519" />
          </svg>
        </div>

        <DashboardSearch classes={classes} />

        <div className="td-hero">
          <Link to="/teacher/exams" className="td-card td-card-dark">
            <span className="td-icon"><Icon name="file" size={24} /></span>
            <h2>Ngân hàng đề thi</h2>
            <p>Kho đề thi & câu hỏi trắc nghiệm</p>
            <span className="td-cta">Mở ngân hàng đề</span>
            <ExamArt />
          </Link>
          <button
            type="button"
            className="td-card td-card-light"
            aria-haspopup="dialog"
            onClick={() => setDialog('create')}
          >
            <span className="td-icon"><Icon name="plus" size={24} /></span>
            <h2>Tạo lớp học mới</h2>
            <p>Đặt tên và mã lớp để học sinh đăng nhập</p>
            <span className="td-cta">Tạo lớp</span>
            <ClassArt />
          </button>
        </div>

        <div className="td-tools" style={{ marginTop: 20 }}>
          <Link to="/teacher/lessons">
            <Icon name="play" size={24} />
            <span><b>Bài giảng</b><small>Chương, bài và tài liệu</small></span>
          </Link>
          <button type="button" aria-haspopup="dialog" onClick={() => setDialog('exam')}>
            <Icon name="text" size={24} />
            <span><b>Bài thi trực tuyến</b><small>Tạo đề, giao cho lớp</small></span>
          </button>
          <button type="button" aria-haspopup="dialog" onClick={() => setDialog('tools')}>
            <Icon name="layers" size={24} />
            <span><b>Công cụ dạy học</b><small>Kho câu hỏi, chấm phiếu, Word</small></span>
          </button>
          <button type="button" aria-haspopup="dialog" onClick={() => setDialog('report')}>
            <Icon name="chart" size={24} />
            <span><b>Báo cáo điểm</b><small>Thống kê theo từng lớp</small></span>
          </button>
        </div>
      </main>

      <aside className="td-side" aria-labelledby="lop-cua-co">
        <div className="td-side-head">
          <h2 id="lop-cua-co">Lớp học</h2>
          {classes.length > 0 && <span>{classes.length} lớp</span>}
        </div>
        {loading && <p>Đang tải...</p>}
        {!loading && classes.length === 0 && (
          <div className="td-class">
            <h3>Chưa có lớp nào</h3>
            <p>Tạo lớp đầu tiên để thêm học sinh và đề thi.</p>
            <button type="button" className="btn" onClick={() => setDialog('create')}>Tạo lớp</button>
          </div>
        )}
        <ul>
          {classes.map((c) => (
            <li className="td-class" key={c.id}>
              {c.grade && <span className="td-grade">KHỐI {c.grade}</span>}
              <h3>{c.class_name}</h3>
              <dl>
                <div>
                  <dt>Mã lớp</dt>
                  <dd>
                    <button type="button" className="code-chip" title="Bấm để sao chép mã lớp" onClick={() => copyCode(c)}>
                      {copied === c.id ? 'Đã sao chép' : c.class_code}
                    </button>
                  </dd>
                </div>
              </dl>
              <div className="td-class-actions">
                <Link to={`/teacher/classes/${c.id}`} className="btn" aria-label={`Quản lý lớp ${c.class_name}`}>Quản lý →</Link>
                <button type="button" className="btn danger" aria-label={`Xóa lớp ${c.class_name}`} onClick={() => handleDeleteClass(c.id, c.class_name)}>
                  Xóa lớp
                </button>
              </div>
            </li>
          ))}
        </ul>
      </aside>

      {dialog === 'create' && (
        <Modal title="Tạo lớp học mới" onClose={() => setDialog(null)}>
          <form onSubmit={handleCreateClass}>
            <label htmlFor="ten-lop">Tên lớp</label>
            <input id="ten-lop" value={className} onChange={(e) => setClassName(e.target.value)} required />
            <label htmlFor="ma-lop">Mã lớp (để học sinh đăng nhập)</label>
            <input id="ma-lop" value={classCode} onChange={(e) => setClassCode(e.target.value)} required />
            <label htmlFor="khoi">Khối</label>
            <select id="khoi" value={grade} onChange={(e) => setGrade(e.target.value)}>
              <option value="10">Khối 10</option>
              <option value="11">Khối 11</option>
              <option value="12">Khối 12</option>
            </select>
            {error && <p role="alert" style={{ color: 'var(--danger)' }}>{error}</p>}
            <div className="modal-actions">
              <button type="button" className="btn secondary" onClick={() => setDialog(null)}>Hủy</button>
              <button type="submit" className="btn">Tạo lớp</button>
            </div>
          </form>
        </Modal>
      )}

      {dialog === 'tools' && (
        <Modal title="Công cụ dạy học" onClose={() => setDialog(null)}>
          <div className="modal-list">
            {TEACHER_TOOLS.map((t) => (
              <Link key={t.to} to={t.to}>
                <Icon name={t.icon} size={22} />
                <span><b>{t.label}</b><small>{t.desc}</small></span>
              </Link>
            ))}
          </div>
        </Modal>
      )}

      {(dialog === 'exam' || dialog === 'report') && (
        <Modal title={dialog === 'exam' ? 'Tạo đề thi cho lớp nào?' : 'Xem báo cáo điểm của lớp nào?'} onClose={() => setDialog(null)}>
          {classes.length === 0 ? (
            <>
              <p>Chưa có lớp nào. Tạo lớp trước, rồi thêm học sinh và đề thi.</p>
              <button type="button" className="btn" onClick={() => setDialog('create')}>Tạo lớp</button>
            </>
          ) : (
            <div className="modal-list">
              {classes.map((c) => (
                <Link key={c.id} to={dialog === 'exam' ? `/teacher/classes/${c.id}/exams/new-hub` : `/teacher/classes/${c.id}?tab=bao-cao`}>
                  <Icon name={dialog === 'exam' ? 'plus' : 'chart'} size={20} />
                  <span><b>{c.class_name}</b><small>{c.grade ? `Khối ${c.grade}, mã ${c.class_code}` : `Mã ${c.class_code}`}</small></span>
                </Link>
              ))}
            </div>
          )}
        </Modal>
      )}
    </div>
  )
}
