import { MouseEvent, memo, useEffect, useRef } from 'react'
import { fitContent, openImage, watchScreen } from '../utils/fitMath'

/**
 * Render HTML có chứa công thức LaTeX ($...$ / $$...$$) bằng MathJax 3.
 * MathJax được cấu hình và nạp sẵn trong index.html (giống cách dự án
 * "taodeword" tham khảo đã dùng) — xử lý tốt các cấu trúc phức tạp
 * (ma trận, hệ phương trình \begin{aligned}...\end{aligned}, phân số lồng
 * nhau...) tốt hơn KaTeX, và không phụ thuộc thêm thư viện nào ở phía app.
 */
declare global {
  interface Window {
    MathJax?: {
      typesetPromise?: (elements?: HTMLElement[]) => Promise<void>
      typesetClear?: (elements?: HTMLElement[]) => void
    }
  }
}

/**
 * Gộp mọi công thức chờ vẽ vào MỘT lượt typeset và chạy nối tiếp: một đề có gần 100 ô chứa công
 * thức, gọi riêng từng ô làm điện thoại yếu bị đơ khi mở đề.
 */
const pending = new Set<HTMLElement>()
let flushTimer: number | null = null
let chain: Promise<void> = Promise.resolve()

function queueTypeset(el: HTMLElement) {
  pending.add(el)
  if (flushTimer === null) flushTimer = window.setTimeout(flushTypeset, 10)
}

function flushTypeset() {
  flushTimer = null
  const batch = [...pending]
  pending.clear()
  chain = chain.then(async () => {
    // Mạng chậm: MathJax chưa nạp xong thì chờ (tối đa 60 giây) rồi vẽ
    for (let i = 0; i < 300 && !window.MathJax?.typesetPromise; i++) await new Promise((r) => setTimeout(r, 200))
    const mj = window.MathJax
    const els = batch.filter((el) => el.isConnected)
    if (els.length === 0) return
    if (!mj?.typesetPromise) return els.forEach(fitContent)
    try {
      mj.typesetClear?.(els)
      await mj.typesetPromise(els)
    } catch (err) {
      console.error('[MathRenderer] Lỗi khi render công thức:', err)
      // Một ô lỗi không được làm hỏng các ô còn lại -> vẽ lại từng ô
      for (const el of els) await mj.typesetPromise([el]).catch(() => undefined)
    }
    els.forEach(fitContent)
    watchScreen()
  })
}

/**
 * Đổi ảnh base64 thành địa chỉ blob ngắn: mỗi ảnh chỉ giải mã một lần, dùng lại khi vẽ lại nội dung.
 */
const blobUrls = new Map<string, string>()
function withBlobImages(html: string): string {
  if (!html.includes('src="data:image/')) return html
  return html.replace(/src="(data:image\/[\w.+-]+;base64,[^"]+)"/g, (whole, data: string) => {
    let url = blobUrls.get(data)
    if (!url) {
      try {
        const comma = data.indexOf(',')
        const bin = atob(data.slice(comma + 1))
        const bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
        url = URL.createObjectURL(new Blob([bytes], { type: data.slice(5, data.indexOf(';')) }))
        blobUrls.set(data, url)
      } catch {
        return whole
      }
    }
    return `src="${url}"`
  })
}

interface Props {
  html: string
  /** Khung xem trước ở trang soạn đề: chờ ngừng gõ mới vẽ lại, ảnh dùng địa chỉ blob cho nhẹ */
  light?: boolean
  className?: string
  block?: boolean
}

function MathRenderer({ html, className = '', block = false, light = false }: Props) {
  const ref = useRef<HTMLDivElement | HTMLSpanElement>(null)
  const lastValue = useRef<string>('')
  const drawn = useRef(false)

  useEffect(() => {
    // "overflow-wrap: anywhere" đặt trên khung ngoài (để chữ thường dài
    // không tràn khung) bị THỪA KẾ xuống bên trong công thức MathJax vẽ ra
    // — trình duyệt hiểu nhầm là được phép ngắt dòng ngay giữa cấu trúc
    // tử số/mẫu số của phân thức (mjx-frac xếp dọc), làm mẫu số bị "ngắt
    // xuyên" và co dúm lại. Công thức 1 dòng (không có cấu trúc xếp tầng)
    // không bị ảnh hưởng nên nhìn vẫn bình thường. Chỉ cần chèn 1 lần duy
    // nhất 1 quy tắc CSS loại trừ riêng phần tử MathJax khỏi việc kế thừa
    // này — không đụng gì đến thuộc tính overflowWrap của khung ngoài.
    if (!document.getElementById('mjx-overflow-fix')) {
      const style = document.createElement('style')
      style.id = 'mjx-overflow-fix'
      style.textContent =
        'mjx-container, mjx-container * { overflow-wrap: normal !important; word-break: normal !important; }'
      document.head.appendChild(style)
    }
  }, [])

  useEffect(() => {
    if (!ref.current) return
    if (lastValue.current === html) return
    if (light && drawn.current) {
      const timer = window.setTimeout(() => {
        if (!ref.current) return
        ref.current.innerHTML = withBlobImages(html)
        lastValue.current = html
        queueTypeset(ref.current)
      }, 350)
      return () => window.clearTimeout(timer)
    }
    drawn.current = true
    ref.current.innerHTML = light ? withBlobImages(html) : html
    lastValue.current = html

    // CÔNG CỤ TẠM THỜI để tìm đúng nguyên nhân lỗi công thức: mở Console
    // (F12) → gõ "allow pasting" nếu bị chặn → gõ window.__MJX_DEBUG__ = true
    // → Enter → tải lại trang. In thẳng ra Console (KHÔNG vẽ lên màn hình)
    // vì nhiều nơi trong app dựng công thức ở vùng ẩn ngoài màn hình (chỉ để
    // chụp ảnh xuất PDF) — vẽ lên màn hình ở những chỗ đó sẽ không bao giờ
    // nhìn thấy được. Chỉ in ra dòng nào CÓ vẻ là phân thức/công thức phức
    // tạp (chứa "frac" hoặc nhiều dấu \) để đỡ ngập Console vì quá nhiều dòng.
    if ((window as any).__MJX_DEBUG__ && /frac|\\\\[a-zA-Z]{3,}/.test(html)) {
      console.log('%c[MJX_DEBUG] mã gốc:', 'color:#ffd400;font-weight:bold', html)
    }

    queueTypeset(ref.current)
  }, [html, light])

  function onClick(e: MouseEvent) {
    const t = e.target as HTMLElement
    // Hình nằm trong phương án: chạm là chọn phương án, không phóng to
    if (t instanceof HTMLImageElement && !light && !t.closest('label, button, a')) openImage(t.src)
  }

  const Tag = block ? 'div' : 'span'
  return (
    <Tag
      ref={ref as any}
      className={`math-html ${className}`}
      onClick={onClick}
      style={{ whiteSpace: block ? 'pre-wrap' : 'normal', overflowWrap: 'anywhere' }}
    />
  )
}

export default memo(MathRenderer)
