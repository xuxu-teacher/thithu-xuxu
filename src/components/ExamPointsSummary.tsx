import { QuestionPart } from '../types'
import { FOUR_PART_TARGET, PART_ORDER, PART_TITLES, pointsByPart } from '../utils/examParts'

/**
 * Bảng tổng hợp số câu / điểm từng phần khi soạn đề, kèm cảnh báo khi đề 4 phần lệch
 * cấu trúc 3 – 2 – 2 – 3 hoặc tổng điểm khác 10.
 */
export default function ExamPointsSummary({
  questions,
  fourPart,
}: {
  questions: { part: QuestionPart; points: number }[]
  fourPart: boolean
}) {
  if (questions.length === 0) return null
  const { by, total } = pointsByPart(questions)
  const warnings: string[] = []

  if (fourPart) {
    if (Math.abs(total - 10) > 1e-9) warnings.push(`Tổng điểm toàn đề đang là ${total}, chưa bằng 10.`)
    for (const part of PART_ORDER) {
      const t = FOUR_PART_TARGET[part]
      if (by[part].count === 0) warnings.push(`Chưa có câu nào ở ${PART_TITLES[part].split('.')[0]}.`)
      else if (Math.abs(by[part].points - t.points) > 1e-9)
        warnings.push(`${PART_TITLES[part].split('.')[0]}: ${by[part].points} điểm (khuyến nghị ${t.points} điểm).`)
    }
  }
  const zeroPoint = questions.filter((q) => !(Number(q.points) > 0)).length
  if (zeroPoint > 0) warnings.push(`${zeroPoint} câu đang có điểm bằng 0.`)

  return (
    <div className="card" style={{ background: 'var(--soft)' }}>
      <h3 style={{ marginTop: 0 }}>Tổng hợp điểm</h3>
      <table className="list">
        <thead>
          <tr>
            <th>Phần</th>
            <th>Số câu</th>
            <th>Điểm</th>
            {fourPart && <th>Khuyến nghị</th>}
          </tr>
        </thead>
        <tbody>
          {PART_ORDER.filter((p) => fourPart || by[p].count > 0).map((p) => (
            <tr key={p}>
              <td>{PART_TITLES[p]}</td>
              <td>{by[p].count}</td>
              <td>{by[p].points}</td>
              {fourPart && (
                <td>
                  {FOUR_PART_TARGET[p].count} câu – {FOUR_PART_TARGET[p].points} điểm
                </td>
              )}
            </tr>
          ))}
          <tr>
            <td>
              <b>Toàn đề</b>
            </td>
            <td>
              <b>{questions.length}</b>
            </td>
            <td>
              <b>{total}</b>
            </td>
            {fourPart && <td>10 điểm</td>}
          </tr>
        </tbody>
      </table>
      {warnings.length > 0 && (
        <div className="explanation" style={{ background: 'var(--warn-light)' }}>
          {warnings.map((w) => (
            <div key={w}>⚠ {w}</div>
          ))}
        </div>
      )}
    </div>
  )
}
