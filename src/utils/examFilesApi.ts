import { supabase } from '../lib/supabaseClient'

export interface ExamFileUrls {
  source: string | null
  solution: string | null
}

/** PostgREST: hàm chưa được tạo trong cơ sở dữ liệu (chưa chạy schema_exam_files.sql). */
function isMissingFunction(err: { code?: string; message?: string }) {
  return err.code === 'PGRST202' || /could not find the function/i.test(err.message || '')
}

/**
 * File đính kèm của 1 đề (máy chủ chỉ trả URL khi học sinh đã nộp bài).
 * Nếu Supabase chưa có hàm mới get_exam_files thì dùng hàm cũ get_exam_pdf_url (chỉ có file đề),
 * để học sinh vẫn tải được file đề giáo viên đã đính kèm.
 */
export async function fetchExamFiles(
  examId: string,
  studentId: string,
): Promise<{ submitted: boolean; files: ExamFileUrls; error: string | null }> {
  const args = { p_exam_id: examId, p_student_id: studentId }
  const { data, error } = await supabase.rpc('get_exam_files', args).maybeSingle()
  if (!error) {
    const f = data as { has_submitted: boolean; source_url: string | null; solution_url: string | null } | null
    return {
      submitted: !!f?.has_submitted,
      files: { source: f?.source_url || null, solution: f?.solution_url || null },
      error: null,
    }
  }
  console.error('get_exam_files', error)
  const none = { source: null, solution: null }
  if (!isMissingFunction(error)) return { submitted: false, files: none, error: error.message }
  const old = await supabase.rpc('get_exam_pdf_url', args)
  if (old.error) return { submitted: false, files: none, error: old.error.message }
  const url = (old.data as string | null) || null
  return { submitted: !!url, files: { source: url, solution: null }, error: null }
}

/** File của mọi đề học sinh đã nộp (trang chủ), có cùng cơ chế dự phòng như trên. */
export async function fetchSubmittedExamFiles(
  studentId: string,
): Promise<{ map: Record<string, ExamFileUrls>; error: string | null }> {
  const args = { p_student_id: studentId }
  const map: Record<string, ExamFileUrls> = {}
  const { data, error } = await supabase.rpc('list_submitted_exam_files', args)
  if (!error) {
    for (const f of (data as { exam_id: string; source_url: string | null; solution_url: string | null }[]) || [])
      map[f.exam_id] = { source: f.source_url, solution: f.solution_url }
    return { map, error: null }
  }
  console.error('list_submitted_exam_files', error)
  if (!isMissingFunction(error)) return { map, error: error.message }
  const old = await supabase.rpc('list_submitted_exam_pdfs', args)
  if (old.error) return { map, error: old.error.message }
  for (const f of (old.data as { exam_id: string; pdf_url: string | null }[]) || [])
    map[f.exam_id] = { source: f.pdf_url, solution: null }
  return { map, error: null }
}
