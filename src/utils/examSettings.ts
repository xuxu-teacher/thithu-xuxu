import { supabase } from '../lib/supabaseClient'
import { Exam } from '../types'

/** Cấu hình "Xem đáp án & chống gian lận" của một đề (các cột trong supabase/nang_cap_2026_12_29.sql). */
export type AnswerRevealMode = 'IMMEDIATE_AFTER_SUBMIT' | 'AFTER_EXAM_DEADLINE'

export interface ExamSettings {
  answer_reveal_mode: AnswerRevealMode
  shuffle_questions: boolean
  shuffle_options: boolean
  require_fullscreen: boolean
  max_violations: number // 0 = chỉ ghi nhận và cảnh báo
}

export const DEFAULT_SETTINGS: ExamSettings = {
  answer_reveal_mode: 'AFTER_EXAM_DEADLINE',
  shuffle_questions: false,
  shuffle_options: false,
  require_fullscreen: false,
  max_violations: 0,
}

export function settingsOf(exam: Partial<Exam>): ExamSettings {
  return {
    answer_reveal_mode: exam.answer_reveal_mode ?? DEFAULT_SETTINGS.answer_reveal_mode,
    shuffle_questions: !!exam.shuffle_questions,
    shuffle_options: !!exam.shuffle_options,
    require_fullscreen: !!exam.require_fullscreen,
    max_violations: exam.max_violations ?? 0,
  }
}

const isDefault = (s: ExamSettings) => JSON.stringify({ ...DEFAULT_SETTINGS, ...s }) === JSON.stringify(DEFAULT_SETTINGS)

/**
 * Lưu tách khỏi bước lưu đề: cơ sở dữ liệu chưa chạy file nâng cấp thì đề vẫn lưu bình thường.
 * Trả về lời cảnh báo cho giáo viên, null nếu ổn.
 */
export async function saveExamSettings(examId: string, s: ExamSettings): Promise<string | null> {
  const { error } = await supabase.from('exams').update(s).eq('id', examId)
  if (!error) return null
  const missing = error.code === 'PGRST204' || error.code === '42703'
  if (missing && isDefault(s)) return null // đúng như cách hệ thống đang chạy
  return (
    'Chưa lưu được phần "Xem đáp án & chống gian lận": ' +
    (missing ? 'cơ sở dữ liệu chưa chạy file supabase/nang_cap_2026_12_29.sql.' : error.message)
  )
}
