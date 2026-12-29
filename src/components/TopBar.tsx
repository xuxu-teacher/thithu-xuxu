import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { TEACHER_TOOLS } from '../utils/teacherTools'
import Icon from './Icon'
import XuXuLogo from './XuXuLogo'

function initials(name: string) {
  const parts = name.trim().split(/\s+/)
  return parts[parts.length - 1]?.[0]?.toUpperCase() || '?'
}

function Tab({ to, label, active }: { to: string; label: string; active: boolean }) {
  return (
    <Link to={to} className="topbar-tab" aria-current={active ? 'page' : undefined}>
      {label}
    </Link>
  )
}

function ToolsMenu({ pathname }: { pathname: string }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onClickOutside)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClickOutside)
      document.removeEventListener('keydown', onKey)
    }
  }, [])

  return (
    <div ref={ref} className="topbar-tools">
      <button
        type="button"
        className="topbar-tab"
        aria-expanded={open}
        aria-current={TEACHER_TOOLS.some((t) => pathname.startsWith(t.to)) ? 'page' : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        Công cụ <Icon name="down" size={15} />
      </button>
      {open && (
        <div className="topbar-menu">
          {TEACHER_TOOLS.map((t) => (
            <Link key={t.to} to={t.to} onClick={() => setOpen(false)}>
              <Icon name={t.icon} size={18} />
              {t.label}
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}

export default function TopBar() {
  const { teacher, student, logoutTeacher, logoutStudent } = useAuth()
  const navigate = useNavigate()
  const { pathname } = useLocation()

  // Một máy có thể còn đăng nhập cả hai vai trò (cô thử bằng tài khoản học sinh): chỉ hiện menu của MỘT vai trò,
  // theo trang đang mở; trang chung thì ưu tiên giáo viên.
  const role = student && (pathname.startsWith('/student') || !teacher) ? 'student' : teacher ? 'teacher' : null
  const at = (...prefixes: string[]) => prefixes.some((p) => pathname.startsWith(p))
  const name = role === 'teacher' ? teacher!.full_name : role === 'student' ? student!.full_name : ''

  if (!role) return null // trang chủ và trang đăng nhập có khung riêng (EntryLayout)

  async function handleLogout() {
    if (role === 'teacher') await logoutTeacher()
    else logoutStudent()
    navigate('/')
  }

  return (
    <header className={`topbar ${pathname === '/teacher/dashboard' || pathname === '/student/dashboard' ? 'topbar-split' : ''}`}>
      <div className="topbar-main">
        <Link to="/" className="topbar-brand">
          <XuXuLogo size={42} />
          <span>
            <b>Lớp Toán Xu Xu</b>
            <small>Thi thử trực tuyến</small>
          </span>
        </Link>
          <nav className="topbar-nav" aria-label="Menu chính">
            {role === 'teacher' ? (
              <>
                <Tab to="/teacher/dashboard" label="Bảng điều khiển" active={at('/teacher/dashboard', '/teacher/classes')} />
                <Tab to="/teacher/lessons" label="Bài giảng" active={at('/teacher/lessons')} />
                <Tab to="/teacher/exams" label="Ngân hàng đề thi" active={at('/teacher/exams')} />
                <ToolsMenu pathname={pathname} />
              </>
            ) : (
              <>
                <Tab to="/student/dashboard" label="Bài thi" active={at('/student/dashboard', '/student/exams')} />
                <Tab to="/student/lessons" label="Bài giảng" active={at('/student/lessons')} />
              </>
            )}
          </nav>
      </div>
        <div className="topbar-right">
          <span className="topbar-user">
            <span className="avatar">{initials(name)}</span>
            <span className="topbar-name">
              {name}
              {role === 'student' && ` (${student!.class_code})`}
            </span>
          </span>
          <button type="button" className="topbar-logout" onClick={handleLogout}>
            Đăng xuất
          </button>
        </div>
    </header>
  )
}
