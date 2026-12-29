import { supabase } from '../lib/supabaseClient'

/**
 * GỌI MÁY CHỦ AN TOÀN KHI MẠNG YẾU / NHIỀU HỌC SINH VÀO CÙNG LÚC
 *  - có thời gian chờ tối đa (không để trang đứng mãi ở "Đang tải...");
 *  - lỗi tạm thời (mất mạng, 408, 429, 5xx) thì tự thử lại: 1s, 2s, 4s, 8s, 16s, mỗi lần lệch
 *    ngẫu nhiên ±25% để cả lớp không cùng gọi lại một lúc;
 *  - lỗi nghiệp vụ (4xx, VD "Cổng thi chưa mở") thì báo ngay, không thử lại.
 * CHỈ dùng cho thao tác gọi lại nhiều lần vẫn cho cùng kết quả.
 */

export interface RetryInfo {
  attempt: number // lần thử lại thứ mấy (từ 1)
  max: number
  delayMs: number
}

export interface CallOptions {
  retries?: number
  timeoutMs?: number
  baseDelayMs?: number // lần thử lại đầu tiên chờ bao lâu (sau đó gấp đôi dần)
  onRetry?: (info: RetryInfo) => void
}

export interface CallError {
  message: string
  status: number // 0 = không kết nối được / quá thời gian chờ
  code?: string
  transient: boolean
}

const BASE_DELAY_MS = 1000

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export function isTransientStatus(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || status >= 500
}

/**
 * Supabase chưa có hàm này (chưa chạy file SQL tương ứng). Hai dạng:
 *  - PGRST202: chính hàm được gọi chưa có;
 *  - 42883: hàm được gọi đã có, nhưng BÊN TRONG nó gọi một hàm khác chưa có
 *    (VD get_exam_result gọi get_exam_files). Cả hai đều phải chuyển sang cách dự phòng.
 */
export function isMissingFunction(err: { code?: string; message?: string } | null): boolean {
  return !!err && (err.code === 'PGRST202' || err.code === '42883' || /could not find the function/i.test(err.message || ''))
}

/** Lỗi cấu hình máy chủ (thiếu hàm/cột/quyền) — không hiện nguyên văn tiếng Anh cho học sinh. */
function isServerSetupError(code?: string): boolean {
  return !!code && /^(42|PGRST)/.test(code)
}

export function backoffDelay(attempt: number, base = BASE_DELAY_MS): number {
  return base * 2 ** (attempt - 1) * (0.75 + Math.random() * 0.5)
}

export function retryMessage({ attempt, max, delayMs }: RetryInfo): string {
  return `Máy chủ đang đông, tự thử lại lần ${attempt}/${max} sau ${Math.max(1, Math.round(delayMs / 1000))} giây...`
}

/** Chạy `task` với thời gian chờ; `task` nhận signal để hủy request khi quá giờ. */
async function withTimeout<T>(timeoutMs: number, task: (signal: AbortSignal) => PromiseLike<T>): Promise<T> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    return await task(ctrl.signal)
  } finally {
    clearTimeout(timer)
  }
}

type Outcome<T> = { data: T; error: null } | { data: null; error: CallError }

async function retryLoop<T>(once: () => Promise<Outcome<T>>, retries: number, onRetry?: (i: RetryInfo) => void, baseDelayMs?: number) {
  for (let attempt = 1; ; attempt++) {
    const r = await once()
    if (!r.error || !r.error.transient || attempt > retries) return r
    const delayMs = backoffDelay(attempt, baseDelayMs)
    onRetry?.({ attempt, max: retries, delayMs })
    await sleep(delayMs)
  }
}

const CONNECTION_MESSAGE = 'Không kết nối được máy chủ. Kiểm tra Wi-Fi/4G rồi thử lại.'

function toCallError(status: number, message?: string, code?: string): CallError {
  const transient = isTransientStatus(status)
  let text = message || `Lỗi ${status}.`
  if (status === 0) text = CONNECTION_MESSAGE
  else if (transient) text = 'Máy chủ đang quá tải, vui lòng thử lại sau ít phút.'
  else if (isServerSetupError(code)) {
    console.error('[máy chủ]', code, message)
    text = `Hệ thống đang được cập nhật. Em chụp màn hình này gửi cô giúp nhé (mã lỗi ${code}).`
  }
  return { message: text, status, code, transient }
}

/** Gọi hàm RPC của Supabase. */
export function callRpc<T>(fn: string, args: Record<string, unknown>, opts: CallOptions = {}): Promise<Outcome<T>> {
  const { retries = 5, timeoutMs = 20_000, baseDelayMs, onRetry } = opts
  return retryLoop<T>(
    async () => {
      try {
        const { data, error, status } = await withTimeout(timeoutMs, (signal) => supabase.rpc(fn, args).abortSignal(signal))
        if (!error) return { data: data as T, error: null }
        return { data: null, error: toCallError(status, error.message, error.code) }
      } catch {
        return { data: null, error: toCallError(0) }
      }
    },
    retries,
    onRetry,
    baseDelayMs,
  )
}

/** GET một địa chỉ trả JSON (VD /api/exam-content). */
export function getJson<T>(url: string, opts: CallOptions = {}): Promise<Outcome<T>> {
  const { retries = 5, timeoutMs = 20_000, onRetry } = opts
  return retryLoop<T>(
    async () => {
      try {
        return await withTimeout(timeoutMs, async (signal): Promise<Outcome<T>> => {
          const r = await fetch(url, { signal })
          if (!r.ok) return { data: null, error: toCallError(r.status) }
          if (!(r.headers.get('content-type') || '').includes('json'))
            return { data: null, error: toCallError(404, 'Địa chỉ không trả về dữ liệu.') }
          return { data: (await r.json()) as T, error: null }
        })
      } catch {
        return { data: null, error: toCallError(0) }
      }
    },
    retries,
    onRetry,
  )
}
