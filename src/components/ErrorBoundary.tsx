import { Component, ReactNode } from 'react'

/** Lỗi hiển thị ở một trang -> báo và cho tải lại, thay vì trắng cả màn hình. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.error('[ErrorBoundary]', error)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="container">
        <div className="card">
          <p>Trang gặp lỗi khi hiển thị. Bài làm (nếu đang thi) vẫn được giữ trên máy này.</p>
          <button className="btn" onClick={() => window.location.reload()}>
            Tải lại trang
          </button>
        </div>
      </div>
    )
  }
}
