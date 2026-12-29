import { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import XuXuLogo from './XuXuLogo'

/** Khung 70/30 cho trang chủ và trang đăng nhập: bên phải là nền vàng với hình vẽ Toán. */
export default function EntryLayout({ children, brand }: { children: ReactNode; brand?: boolean }) {
  return (
    <div className="entry">
      <main className="entry-main">
        {brand && (
          <Link to="/" className="topbar-brand entry-brand">
            <XuXuLogo size={42} />
            <span>
              <b>Lớp Toán Xu Xu</b>
              <small>Thi thử trực tuyến</small>
            </span>
          </Link>
        )}
        <div className="entry-content">{children}</div>
      </main>
      <div className="entry-side" aria-hidden="true">
        {/* Hệ trục với parabol, hình chóp có đường cao, đường tròn nội tiếp */}
        <svg viewBox="0 0 320 720" preserveAspectRatio="xMidYMid meet">
          <g fill="none" stroke="#0E455B" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M40 200h240M160 230V40M150 52l10-14 10 14M268 190l14 10-14 10" />
            <path d="M88 70q72 250 144 0" stroke="#fff" strokeWidth="8" />
            <path d="M160 290 60 430l70 40 130-30zM160 290l-30 180" />
            <path d="M60 430l110-24 90 34M170 406l-10-116" strokeDasharray="3 13" />
            <path d="M52 680h216L140 520z" />
            <circle cx="149" cy="626" r="53" stroke="#fff" strokeWidth="8" />
          </g>
          <circle cx="160" cy="195" r="8" fill="#0E455B" />
          <circle cx="149" cy="626" r="6" fill="#0E455B" />
        </svg>
      </div>
    </div>
  )
}
