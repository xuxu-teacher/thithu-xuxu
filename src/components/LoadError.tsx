/** Báo lỗi tải dữ liệu kèm nút thử lại — để học sinh không hiểu nhầm lỗi mạng là "cô chưa đăng gì". */
export default function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="card">
      <p style={{ color: 'var(--danger)' }}>{message}</p>
      <button className="btn" onClick={onRetry}>
        Thử lại
      </button>
    </div>
  )
}
