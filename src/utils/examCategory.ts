import { supabase } from '../lib/supabaseClient'

/**
 * Chuyên mục đề thi: phân loại, nhận diện đề cũ theo tên và sinh tên chuẩn.
 * Cột category/chapter_label nằm trong supabase/nang_cap_2026_12_31_chuyen_muc.sql. Chưa chạy file đó thì
 * web vẫn chạy: chuyên mục được đọc ra từ tên đề.
 */
export type ExamCategory = 'on_gk1' | 'on_ck1' | 'on_gk2' | 'on_ck2' | 'on_chuong' | 'tnthpt'

/** Nhóm dùng để hiển thị: 6 chuyên mục + 3 nhóm chỉ dành cho đề cũ chưa phân loại. */
export type CategoryKey = ExamCategory | 'online' | 'tuan' | 'khac'

export const CATEGORIES: { value: ExamCategory; label: string; full: string }[] = [
  { value: 'on_gk1', label: 'Ôn GK1', full: 'Ôn giữa kì 1' },
  { value: 'on_ck1', label: 'Ôn CK1', full: 'Ôn cuối kì 1' },
  { value: 'on_gk2', label: 'Ôn GK2', full: 'Ôn giữa kì 2' },
  { value: 'on_ck2', label: 'Ôn CK2', full: 'Ôn cuối kì 2' },
  { value: 'on_chuong', label: 'Ôn tập chương', full: 'Theo từng chương' },
  { value: 'tnthpt', label: 'Luyện đề TNTHPT', full: 'Luyện đề thi TN THPT' },
]

const EXTRA_LABELS = { online: 'ĐỀ ONLINE', tuan: 'Đề tuần', khac: 'Khác' }

export function categoryLabel(key: CategoryKey): string {
  return CATEGORIES.find((c) => c.value === key)?.label ?? EXTRA_LABELS[key as keyof typeof EXTRA_LABELS]
}

/** Bỏ dấu, chữ thường, dấu câu thành khoảng trắng: để so từ khóa và tìm kiếm. */
export function plain(s: string): string {
  return s
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

// "GK1", "GKI", "GHK1", "giữa kì 1", "giữa học kỳ I", "giữa HK1"...
const TERM = '(?:hoc )?(?:hk|k[iy]|k(?= ?\\d))? ?'
const RULES: [RegExp, CategoryKey][] = [
  [new RegExp(`\\b(?:(?:kt)?gh?k|giua ${TERM}) ?(?:2|ii)\\b`), 'on_gk2'],
  [new RegExp(`\\b(?:(?:kt)?gh?k|giua ${TERM}) ?(?:1|i)\\b`), 'on_gk1'],
  [new RegExp(`\\b(?:(?:kt)?ch?k|cuoi ${TERM}) ?(?:2|ii)\\b|\\bcuoi nam\\b`), 'on_ck2'],
  [new RegExp(`\\b(?:(?:kt)?ch?k|cuoi ${TERM}) ?(?:1|i)\\b`), 'on_ck1'],
  [/\btn ?thpt|\bthpt ?qg\b|\btot nghiep\b/, 'tnthpt'],
  [/\bchuong\b/, 'on_chuong'],
  [/\btuan\b/, 'tuan'],
]

export const isOnlineTitle = (title: string) => /\bon ?line\b/.test(plain(title))

const isCategory = (v: unknown): v is ExamCategory => CATEGORIES.some((c) => c.value === v)

/** Chuyên mục của một đề: ưu tiên giá trị đã lưu; đề cũ thì suy từ tên (chỉ để hiển thị, không ghi vào dữ liệu). */
export function categoryOf(exam: { title: string; category?: string | null }): CategoryKey {
  if (isCategory(exam.category)) return exam.category
  const t = plain(exam.title)
  return RULES.find(([re]) => re.test(t))?.[1] ?? (isOnlineTitle(exam.title) ? 'online' : 'khac')
}

// ---------- Lọc ----------
export type CategoryFilter = 'all' | CategoryKey

export function matchCategory(exam: { title: string; category?: string | null }, f: CategoryFilter): boolean {
  if (f === 'all') return true
  // "ĐỀ ONLINE" là nhãn đi kèm: đề [Ôn CK1] ... Đề Online thuộc cả hai nhóm.
  return f === 'online' ? isOnlineTitle(exam.title) : categoryOf(exam) === f
}

const FILTER_ORDER: CategoryFilter[] = ['all', 'online', ...CATEGORIES.map((c) => c.value), 'tuan', 'khac']

/** Các nút lọc kèm số lượng. hideEmpty: ẩn mọi nhóm rỗng; nếu không thì chỉ ẩn "Đề tuần" và "Khác" khi rỗng. */
export function categoryFilters(exams: { title: string; category?: string | null }[], hideEmpty = false) {
  return FILTER_ORDER.map((key) => ({
    key,
    label: key === 'all' ? 'Tất cả' : categoryLabel(key),
    count: exams.filter((e) => matchCategory(e, key)).length,
  })).filter((f) => f.key === 'all' || f.count > 0 || (!hideEmpty && f.key !== 'tuan' && f.key !== 'khac'))
}

// ---------- Trạng thái cổng thi ----------
export type GateStatus = 'open' | 'upcoming' | 'closed'
export const GATE_LABEL: Record<GateStatus, string> = { open: 'Đang mở', upcoming: 'Chưa mở', closed: 'Đã đóng' }

export function gateStatus(exam: { open_at: string; close_at: string }, now: number): GateStatus {
  if (now < new Date(exam.open_at).getTime()) return 'upcoming'
  return now <= new Date(exam.close_at).getTime() ? 'open' : 'closed'
}

// ---------- Tên chuẩn ----------
const pad = (n: number) => String(n).padStart(2, '0')

/** "Chương 1", "1", "C01", "Chương 1. Đạo hàm" -> "C01"; tên không có số thì giữ nguyên. */
export function chapterCode(chapter: string): string {
  const t = chapter.trim()
  const m = /^(?:chuong|c)? ?0*(\d{1,2})\b/.exec(plain(t))
  return m ? `C${pad(Number(m[1]))}` : t
}

const titlePrefix = (category: ExamCategory, chapter: string) =>
  `[${categoryLabel(category)}] ` + (category === 'on_chuong' && chapter.trim() ? `${chapterCode(chapter)} - ` : '')

/**
 * Số thứ tự kế tiếp của chuyên mục trong lớp (Ôn tập chương: đếm riêng từng chương).
 * Lấy số lớn nhất đã dùng nên xóa bớt đề cũng không sinh số trùng; đề cũ chưa theo mẫu vẫn được đếm.
 */
export function nextNumber(
  existing: { title: string; category?: string | null }[],
  category: ExamCategory,
  chapter: string,
): number {
  const prefix = titlePrefix(category, chapter)
  let max = 0
  let count = 0
  for (const e of existing) {
    const standard = e.title.startsWith(prefix)
    if (standard || (category !== 'on_chuong' && categoryOf(e) === category)) count++
    const m = standard && /^Đề (\d+)/.exec(e.title.slice(prefix.length))
    if (m) max = Math.max(max, Number(m[1]))
  }
  return Math.max(max, count) + 1
}

/** Tên file gốc -> ghi chú ngắn. */
export function shortFileName(name: string): string {
  const s = name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_\s]+/g, ' ').trim()
  return s.length > 40 ? s.slice(0, 40).replace(/\s+\S*$/, '') + '…' : s
}

export function buildTitle(p: { category: ExamCategory; chapter: string; number: number; note: string; online: boolean }): string {
  const notes = [p.online && !isOnlineTitle(p.note) ? 'Đề Online' : '', p.note.trim()].filter(Boolean)
  return [`${titlePrefix(p.category, p.chapter)}Đề ${pad(p.number)}`, ...notes].join(' - ')
}

// ---------- Lưu ----------
/**
 * Lưu tách khỏi bước lưu đề: cơ sở dữ liệu chưa nâng cấp thì đề vẫn lưu bình thường.
 * Trả về lời cảnh báo, null nếu ổn.
 */
export async function saveExamCategory(
  table: 'exams' | 'practice_exams',
  id: string,
  category: ExamCategory | null,
  chapter: string,
): Promise<string | null> {
  const { error } = await supabase
    .from(table)
    .update({ category, chapter_label: category === 'on_chuong' ? chapter.trim() || null : null })
    .eq('id', id)
  if (!error) return null
  const missing = error.code === 'PGRST204' || error.code === '42703'
  return (
    'Chưa lưu được chuyên mục vào cơ sở dữ liệu (web tạm nhận chuyên mục theo tên đề): ' +
    (missing ? 'chưa chạy file supabase/nang_cap_2026_12_31_chuyen_muc.sql.' : error.message)
  )
}
