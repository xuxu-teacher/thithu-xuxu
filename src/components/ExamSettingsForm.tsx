import { AnswerRevealMode, ExamSettings } from '../utils/examSettings'

interface Props {
  value: ExamSettings
  onChange: (next: ExamSettings) => void
  hasEssay?: boolean
}

const REVEAL: { mode: AnswerRevealMode; title: string; desc: string }[] = [
  {
    mode: 'AFTER_EXAM_DEADLINE',
    title: 'Sau giờ đóng cổng thi',
    desc: 'Nộp xong chỉ báo "đã nộp thành công". Điểm, đáp án, lời giải và file đề mở khi hết giờ đóng cổng.',
  },
  {
    mode: 'IMMEDIATE_AFTER_SUBMIT',
    title: 'Ngay sau khi nộp bài',
    desc: 'Nộp xong xem được ngay điểm, đáp án và lời giải. Em nộp sớm có thể gửi đáp án cho bạn đang thi.',
  },
]

export default function ExamSettingsForm({ value, onChange, hasEssay }: Props) {
  const set = (patch: Partial<ExamSettings>) => onChange({ ...value, ...patch })
  const check = (key: 'shuffle_questions' | 'shuffle_options' | 'require_fullscreen', text: string, note: string) => (
    <label className="check-row">
      <input type="checkbox" checked={value[key]} onChange={(e) => set({ [key]: e.target.checked })} />
      <span>
        {text}
        <small>{note}</small>
      </span>
    </label>
  )

  return (
    <div className="card">
      <h2>Xem đáp án & chống gian lận</h2>
      <label>Học sinh được xem điểm, đáp án và lời giải</label>
      {REVEAL.map((r) => (
        <label className="check-row" key={r.mode}>
          <input
            type="radio"
            name="answer_reveal_mode"
            checked={value.answer_reveal_mode === r.mode}
            onChange={() => set({ answer_reveal_mode: r.mode })}
          />
          <span>
            {r.title}
            <small>{r.desc}</small>
          </span>
        </label>
      ))}

      <label style={{ marginTop: 14 }}>Trong lúc thi</label>
      {check('shuffle_questions', 'Đảo thứ tự câu hỏi', 'Mỗi em một thứ tự, chỉ đảo trong cùng một phần. Tải lại trang không đổi.')}
      {check('shuffle_options', 'Đảo phương án A, B, C, D', 'Tự bỏ qua câu có phương án kiểu "Cả A và B", "Tất cả đều đúng".')}
      {check('require_fullscreen', 'Bắt buộc toàn màn hình', 'iPhone không hỗ trợ nên các máy này vẫn thi bình thường.')}

      <label style={{ marginTop: 14 }}>Số lần rời màn hình cho phép (0 = chỉ ghi nhận, không tự nộp)</label>
      <input
        type="number"
        min={0}
        max={50}
        value={value.max_violations}
        onChange={(e) => set({ max_violations: Math.max(0, Math.min(50, Math.floor(Number(e.target.value) || 0))) })}
        style={{ maxWidth: 140 }}
      />
      {value.max_violations > 0 && (
        <p style={{ fontSize: 13, marginTop: -6 }}>
          {hasEssay
            ? 'Đề có tự luận: vượt quá số lần này chỉ cảnh báo, không tự nộp, vì học sinh còn phải tải ảnh bài làm.'
            : `Rời màn hình lần thứ ${value.max_violations + 1} thì hệ thống tự nộp bài.`}
        </p>
      )}
    </div>
  )
}
