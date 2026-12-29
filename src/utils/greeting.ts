/** Lời chào theo giờ trên máy người dùng */
export function greeting(): string {
  const h = new Date().getHours()
  return h < 12 ? 'Chào buổi sáng' : h < 18 ? 'Chào buổi chiều' : 'Chào buổi tối'
}
