import { ReactNode } from 'react'
import { Link } from 'react-router-dom'

/** Đầu trang dùng chung: đường dẫn quay lại, tiêu đề lớn, mô tả và nút hành động chính. */
export default function PageHeader({
  back,
  title,
  children,
  actions,
}: {
  back?: { to: string; label: string }[]
  title: ReactNode
  children?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header className="page-header">
      {back && (
        <nav className="breadcrumb no-print" aria-label="Quay lại">
          {back.map((b) => (
            <Link key={b.to} to={b.to}>
              ← {b.label}
            </Link>
          ))}
        </nav>
      )}
      <div className="page-header-row">
        <h1>{title}</h1>
        {actions && <div className="page-actions no-print">{actions}</div>}
      </div>
      {children && <div className="page-desc">{children}</div>}
    </header>
  )
}
