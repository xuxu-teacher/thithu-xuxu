import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { CURRICULUM_TOPICS } from '../data/curriculumTopics'
import {
  CATEGORIES,
  CategoryFilter,
  ExamCategory,
  buildTitle,
  categoryFilters,
  categoryLabel,
  categoryOf,
  isOnlineTitle,
  nextNumber,
  shortFileName,
} from '../utils/examCategory'
import '../category.css'

type Named = { title: string; category?: string | null }

/** Nhãn màu của đề: chuyên mục, thêm nhãn ONLINE nếu tên đề có chữ "Online". */
export function CategoryBadge({ exam }: { exam: Named }) {
  const key = categoryOf(exam)
  return (
    <span className="cat-badges">
      <span className={`cat-badge cat-${key}`}>{categoryLabel(key)}</span>
      {key !== 'online' && isOnlineTitle(exam.title) && <span className="cat-badge cat-online">ONLINE</span>}
    </span>
  )
}

/** Hàng nút lọc theo chuyên mục, có đếm số lượng. */
export function CategoryPills({
  exams,
  value,
  onChange,
  hideEmpty,
}: {
  exams: Named[]
  value: CategoryFilter
  onChange: (f: CategoryFilter) => void
  hideEmpty?: boolean
}) {
  return (
    <div className="cat-pills" role="group" aria-label="Lọc theo chuyên mục">
      {categoryFilters(exams, hideEmpty).map((f) => (
        <button key={f.key} type="button" className="cat-pill" aria-pressed={value === f.key} onClick={() => onChange(f.key)}>
          {f.label} <span>{f.count}</span>
        </button>
      ))}
    </div>
  )
}

/** Ô nhập chương, gợi ý theo SGK của khối. */
export function ChapterInput({ grade, value, onChange }: { grade?: string | null; value: string; onChange: (v: string) => void }) {
  const topics = CURRICULUM_TOPICS[grade as '10' | '11' | '12'] || []
  return (
    <>
      <input list="chapter-options" value={value} onChange={(e) => onChange(e.target.value)} placeholder="VD: Chương 1" aria-label="Số hoặc tên chương" />
      <datalist id="chapter-options">
        {topics.map((t, i) => (
          <option key={t} value={`Chương ${i + 1}. ${t}`} />
        ))}
      </datalist>
    </>
  )
}

/** Trạng thái phần "Chuyên mục + tên đề" của các form tạo đề. */
export function useExamNaming(classId: string | undefined) {
  const [existing, setExisting] = useState<Named[]>([])
  const [grade, setGrade] = useState<string | null>(null)
  const [category, setCategory] = useState<ExamCategory | null>(null)
  const [chapter, setChapter] = useState('')
  const [online, setOnline] = useState(false)
  const [note, setNote] = useState('')
  const [manual, setManual] = useState<string | null>(null) // null = dùng tên tự động

  useEffect(() => {
    let alive = true
    // select('*'): cột category có thể chưa tồn tại nếu chưa chạy file nâng cấp
    Promise.all([
      supabase.from('exams').select('*').eq('class_id', classId),
      supabase.from('practice_exams').select('*').eq('class_id', classId),
      supabase.from('classes').select('grade').eq('id', classId).single(),
    ]).then(([a, b, c]) => {
      if (!alive) return
      setExisting([...((a.data as Named[]) || []), ...((b.data as Named[]) || [])])
      setGrade((c.data as { grade?: string } | null)?.grade ?? null)
    })
    return () => {
      alive = false
    }
  }, [classId])

  const autoTitle = useMemo(
    () => (category ? buildTitle({ category, chapter, number: nextNumber(existing, category, chapter), note, online }) : ''),
    [existing, category, chapter, note, online],
  )
  const title = manual ?? autoTitle

  return {
    grade, category, setCategory, chapter, setChapter, online, setOnline, note, setNote,
    title,
    isManual: manual !== null,
    setTitle: setManual,
    /** Lấy tên file làm ghi chú nếu cô chưa tự ghi. */
    applyFileName: (name: string) => setNote((n) => n || shortFileName(name)),
    /** Lỗi cần sửa trước khi lưu, null nếu ổn. */
    problem: (): string | null => {
      if (!category) return 'Chọn "Chuyên mục / Mục đích đề thi" trước khi lưu.'
      if (category === 'on_chuong' && !chapter.trim()) return 'Nhập số hoặc tên chương cho đề ôn tập chương.'
      return title.trim() ? null : 'Điền tên đề thi.'
    },
  }
}

export type ExamNaming = ReturnType<typeof useExamNaming>

export function ExamNamingFields({ naming: n }: { naming: ExamNaming }) {
  return (
    <>
      <fieldset className="cat-field">
        <legend>
          Chuyên mục / Mục đích đề thi <span aria-hidden="true">*</span>
        </legend>
        <div className="cat-choices">
          {CATEGORIES.map((c) => (
            <label key={c.value} className={n.category === c.value ? 'is-picked' : ''}>
              <input type="radio" name="exam-category" required checked={n.category === c.value} onChange={() => n.setCategory(c.value)} />
              <span>
                <b>{c.label}</b>
                <small>{c.full}</small>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {n.category === 'on_chuong' && (
        <>
          <label>Chương (nhập số hoặc chọn trong danh sách)</label>
          <ChapterInput grade={n.grade} value={n.chapter} onChange={n.setChapter} />
        </>
      )}

      <label htmlFor="exam-note">Ghi chú ngắn trong tên đề (tùy chọn, tự lấy từ tên file khi tải lên)</label>
      <input id="exam-note" value={n.note} onChange={(e) => n.setNote(e.target.value)} placeholder="VD: Khối 12" />
      <label className="check-row" style={{ marginBottom: 12 }}>
        <input type="checkbox" checked={n.online} onChange={(e) => n.setOnline(e.target.checked)} />
        <span>
          Đây là ĐỀ ONLINE
          <small>Thêm "Đề Online" vào tên để lọc nhanh và hiện ở cột "Đề Online mới nhất".</small>
        </span>
      </label>

      <label htmlFor="exam-title">Tên đề thi {n.isManual ? '(đã sửa tay)' : '(tự động, sửa được)'}</label>
      <input
        id="exam-title"
        value={n.title}
        onChange={(e) => n.setTitle(e.target.value)}
        placeholder="Chọn chuyên mục để tự sinh tên"
        required
      />
      {n.isManual && (
        <button type="button" className="btn secondary" style={{ padding: '4px 12px', fontSize: 12.5, marginBottom: 14 }} onClick={() => n.setTitle(null)}>
          Dùng lại tên tự động
        </button>
      )}
    </>
  )
}
