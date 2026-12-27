import { useLayoutEffect, useMemo, useRef } from 'react'
import { handlePasteImage } from '../utils/imagePaste'

/**
 * Ô soạn nội dung câu hỏi / lời giải.
 *
 * Ảnh được lưu ngay trong nội dung dưới dạng mã base64 dài hàng trăm nghìn ký tự. Để nguyên mã đó trong
 * <textarea> thì mỗi phím gõ trình duyệt phải chép và dàn lại toàn bộ -> vài ảnh là hết bộ nhớ, Chrome
 * báo "Aw, Snap! STATUS_BREAKPOINT". Vì vậy ô soạn chỉ hiện nhãn [[Ảnh 1]]; nội dung lưu vẫn có ảnh đầy đủ.
 * Xóa nhãn = xóa ảnh; cắt/dán nhãn sang chỗ khác (kể cả câu khác) = chuyển ảnh.
 */
const IMG_RE = /<img\b[^>]*?\bsrc="data:[^"]*"[^>]*>/gi
const LABEL_RE = /\[\[Ảnh (\d+)\]\]/g

// Dùng chung mọi ô để nhãn dán sang câu khác vẫn đúng ảnh
const idByTag = new Map<string, number>()
const tagById = new Map<number, string>()

function toText(html: string): string {
  if (!html.includes('data:')) return html
  return html.replace(IMG_RE, (tag) => {
    let id = idByTag.get(tag)
    if (id === undefined) {
      id = idByTag.size + 1
      idByTag.set(tag, id)
      tagById.set(id, tag)
    }
    return `[[Ảnh ${id}]]`
  })
}

function toHtml(text: string): string {
  return text.normalize('NFC').replace(LABEL_RE, (label, id) => tagById.get(Number(id)) ?? label)
}

interface Props {
  value: string
  rows?: number
  onChange: (html: string) => void
}

export default function HtmlEditor({ value, rows = 3, onChange }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const last = useRef<{ html: string; text: string } | null>(null)
  const caret = useRef<number | null>(null)

  // Nội dung do chính ô này vừa gõ ra thì đã biết sẵn phần chữ, không phải quét lại mã ảnh
  const text = useMemo(() => (last.current?.html === value ? last.current.text : toText(value)), [value])

  useLayoutEffect(() => {
    if (caret.current === null || !ref.current) return
    ref.current.setSelectionRange(caret.current, caret.current)
    caret.current = null
  }, [text])

  function emit(nextText: string) {
    const html = toHtml(nextText)
    last.current = { html, text: nextText }
    onChange(html)
  }

  return (
    <textarea
      ref={ref}
      rows={rows}
      value={text}
      onChange={(e) => emit(e.target.value)}
      onPaste={(e) =>
        handlePasteImage(e, (img) => {
          const el = ref.current
          if (!el) return
          const label = toText(img)
          const at = el.selectionStart
          caret.current = at + label.length
          emit(el.value.slice(0, at) + label + el.value.slice(el.selectionEnd))
        })
      }
    />
  )
}
