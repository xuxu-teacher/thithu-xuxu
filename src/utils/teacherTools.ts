import type { IconName } from '../components/Icon'

/** Các công cụ của giáo viên: dùng chung cho menu "Công cụ" và trang Bảng điều khiển. */
export const TEACHER_TOOLS: { to: string; label: string; desc: string; icon: IconName }[] = [
  { to: '/teacher/question-bank', label: 'Kho câu hỏi', desc: 'Tải đề lên, tự phân loại', icon: 'layers' },
  { to: '/teacher/paper-grading', label: 'Chấm phiếu giấy', desc: 'Chấm từ ảnh chụp phiếu', icon: 'camera' },
  { to: '/teacher/gan-id', label: 'Gán ID đề thi', desc: 'Gán mã ID6 cho đề PDF', icon: 'tag' },
  { to: '/teacher/word-standardize', label: 'Hỗ trợ Word', desc: 'Chuẩn hóa file Word', icon: 'text' },
  { to: '/teacher/management', label: 'Quản lý', desc: 'Giấy tờ sổ sách dạy thêm', icon: 'folder' },
]
