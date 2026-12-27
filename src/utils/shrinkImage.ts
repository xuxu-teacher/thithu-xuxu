/** Ảnh nặng hơn mức này (tính theo độ dài data URL, ~300 KB) mới cần thu nhỏ. */
const HEAVY = 400_000
const MAX_SIDE = 1600

/** Thu ảnh quá nặng (ảnh chụp/scan) về tối đa 1600px. Ảnh nhẹ hoặc không đọc được: trả lại nguyên bản. */
export async function shrinkDataUrl(dataUrl: string): Promise<string> {
  if (dataUrl.length <= HEAVY || !/^data:image\/(png|jpeg|bmp|webp);base64,/.test(dataUrl)) return dataUrl
  try {
    const el = new Image()
    el.src = dataUrl
    await el.decode()
    const k = Math.min(1, MAX_SIDE / Math.max(el.naturalWidth, el.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(el.naturalWidth * k)
    canvas.height = Math.round(el.naturalHeight * k)
    const ctx = canvas.getContext('2d')
    if (!ctx) return dataUrl
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(el, 0, 0, canvas.width, canvas.height)
    const out = canvas.toDataURL('image/jpeg', 0.88)
    canvas.width = canvas.height = 0
    return out.length < dataUrl.length ? out : dataUrl
  } catch {
    return dataUrl
  }
}
