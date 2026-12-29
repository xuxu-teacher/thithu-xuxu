import JSZip from 'jszip'

/**
 * Ô "File chỉ đề": hỏi lại nếu file Word có vẻ còn đáp án hoặc lời giải (VD chọn nhầm file full đáp án).
 * Trả về true nếu được phép dùng file. File PDF và .doc không đọc được nhanh nên bỏ qua bước này.
 */
export async function confirmExamOnlyFile(file: File): Promise<boolean> {
  if (!/\.docx$/i.test(file.name)) return true
  let text = ''
  try {
    const zip = await JSZip.loadAsync(file)
    const xml = (await zip.file('word/document.xml')?.async('string')) || ''
    text = xml.replace(/<\/w:p>/g, '\n').replace(/<[^>]*>/g, '').normalize('NFC')
  } catch {
    return true
  }
  const found = text.match(/lời giải|hướng dẫn giải|hướng dẫn chấm|bảng đáp án|đáp án\s*:|chọn\s+(đáp án\s+)?[ABCD]\b/i)
  if (!found) return true
  return window.confirm(
    `File "${file.name}" có chữ "${found[0]}", có thể còn đáp án hoặc lời giải. Học sinh sẽ tải được file này.\n\nVẫn dùng làm file chỉ đề?`,
  )
}
