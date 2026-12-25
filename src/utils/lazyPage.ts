import { ComponentType, lazy } from 'react'

const RELOAD_FLAG = 'lazy_page_reloaded_at'

/**
 * Tải trang khi cần. Nếu web vừa được cập nhật, file cũ không còn trên máy chủ -> tự tải lại
 * trang một lần để lấy bản mới (không lặp vô hạn khi mất mạng).
 */
export function lazyPage(load: () => Promise<{ default: ComponentType }>) {
  return lazy(async () => {
    try {
      return await load()
    } catch (err) {
      let last = Date.now()
      try {
        last = Number(sessionStorage.getItem(RELOAD_FLAG)) || 0
        sessionStorage.setItem(RELOAD_FLAG, String(Date.now()))
      } catch {
        /* không dùng được sessionStorage -> không tự tải lại */
      }
      if (navigator.onLine && Date.now() - last > 60_000) {
        window.location.reload()
        return new Promise<never>(() => undefined)
      }
      throw err
    }
  })
}
