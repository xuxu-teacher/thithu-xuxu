import { Link } from 'react-router-dom'
import EntryLayout from '../components/EntryLayout'
import XuXuLogo from '../components/XuXuLogo'

const features = [
  { title: 'Đúng cấu trúc Bộ GDĐT', desc: 'Trắc nghiệm, đúng/sai 4 ý, trả lời ngắn theo định dạng thi tốt nghiệp THPT.' },
  { title: 'Công thức toán rõ nét', desc: 'Nhận công thức từ Word, kể cả MathType và Equation.' },
  { title: 'Thống kê điểm số', desc: 'Điểm trung bình, cao nhất, thấp nhất và phổ điểm của cả lớp sau mỗi đợt thi.' },
  { title: 'Lưu trữ trọn bộ đề', desc: 'Học sinh tải đề về luyện lại sau khi thi.' },
]

export default function Home() {
  return (
    <EntryLayout>
      <XuXuLogo size={96} />
      <h1 className="entry-title">Lớp Toán Xu Xu</h1>
      <p className="entry-lead">Thi thử trực tuyến, bám sát cấu trúc đề thi của Bộ Giáo dục và Đào tạo.</p>
      <div className="role-cards">
        <Link to="/teacher/login" className="role-card role-teacher">
          <b>Tôi là Giáo viên</b>
          <span>Tạo đề, giao bài, xem điểm</span>
          <i aria-hidden="true">→</i>
        </Link>
        <Link to="/student/login" className="role-card role-student">
          <b>Tôi là Học sinh</b>
          <span>Vào thi, xem bài giảng, luyện đề</span>
          <i aria-hidden="true">→</i>
        </Link>
      </div>
      <dl className="entry-features">
        {features.map((f) => (
          <div key={f.title}>
            <dt>{f.title}</dt>
            <dd>{f.desc}</dd>
          </div>
        ))}
      </dl>
    </EntryLayout>
  )
}
