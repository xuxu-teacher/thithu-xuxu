/**
 * GIÚP CÔNG THỨC, BẢNG VỪA MÀN HÌNH HẸP (điện thoại)
 * MathJax 3 không tự xuống dòng và công thức dài bị cắt mất phần bên phải. Với mỗi công thức rộng hơn khung:
 *   1) cho xuống dòng trước các dấu =, <, +, −, ⇔... (không ngắt bên trong ngoặc);
 *   2) vẫn còn rộng (phân thức, căn dài): thu nhỏ, không quá MIN_SCALE để còn đọc được;
 *   3) vẫn không vừa: cho vuốt ngang, có dòng nhắc.
 * Công thức đã vừa khung giữ nguyên.
 */
const MIN_SCALE = 0.8

const codes = (list: string) => new Set(list.split(' ').map((c) => `mjx-c${c}`))
const OPEN = codes('28 5B 7B')
const CLOSE = codes('29 5D 7D')
// = < > ≤ ≥ ≠ ≈ ∈ ⇒ ⇔ → ⊥ + − ∪ ∩ -
const BREAK_BEFORE = codes('3D 3C 3E 2264 2265 2260 2248 2208 21D2 21D4 2192 22A5 2B 2212 222A 2229')
const BREAK_AFTER = codes('2C 3B')

const glyphOf = (el: Element) => {
  if (!/^mjx-(mo|mtext|mspace)$/i.test(el.localName)) return ''
  const glyphs = el.querySelectorAll('mjx-c')
  return glyphs.length === 1 ? Array.from(glyphs[0].classList).find((c) => /^mjx-c[0-9A-F]+$/.test(c)) || '' : ''
}

/** Gom các ký hiệu thành từng cụm không ngắt; trình duyệt chỉ xuống dòng giữa hai cụm. */
function allowBreaks(box: HTMLElement) {
  if (box.classList.contains('math-wrap')) return
  let row: Element | null = box.querySelector('mjx-math')
  while (row && row.children.length === 1 && /^mjx-(mrow|mstyle|texatom)$/i.test(row.children[0].localName)) row = row.children[0]
  if (!row || row.children.length < 3) return

  const groups: Element[][] = [[]]
  let depth = 0
  let prevOperator = true // dấu "−" ngay sau "=" là dấu âm, không tách khỏi số
  let breakNext = false
  for (const el of Array.from(row.children)) {
    const g = glyphOf(el)
    const isText = /^mjx-mtext$/i.test(el.localName) && !g
    const operator = BREAK_BEFORE.has(g)
    const current = groups[groups.length - 1]
    if (current.length > 0 && depth === 0 && (breakNext || isText || (operator && !prevOperator))) groups.push([el])
    else current.push(el)
    breakNext = depth === 0 && (isText || BREAK_AFTER.has(g))
    if (OPEN.has(g)) depth++
    if (CLOSE.has(g)) depth = Math.max(0, depth - 1)
    prevOperator = operator || (prevOperator && /^mjx-mspace$/i.test(el.localName))
  }
  if (groups.length < 2) return
  for (const g of groups) {
    const span = document.createElement('span')
    span.className = 'math-part'
    row.insertBefore(span, g[0])
    span.append(...g)
  }
  box.classList.add('math-wrap')
}

/** Bề rộng chỗ trống dành cho công thức: phần tử khối gần nhất, trừ lề trong. */
function roomFor(box: HTMLElement): number {
  let el = box.parentElement
  while (el && getComputedStyle(el).display === 'inline') el = el.parentElement
  if (!el) return Infinity
  const s = getComputedStyle(el)
  return el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)
}

/** Bề rộng của cụm rộng nhất không thể ngắt thêm. */
function unbreakableWidth(box: HTMLElement): number {
  const parts = box.classList.contains('math-wrap')
    ? Array.from(box.querySelectorAll('.math-part'))
    : [box.querySelector('mjx-math') || box]
  return Math.max(...parts.map((p) => p.getBoundingClientRect().width))
}

function fitOne(box: HTMLElement) {
  if (box.closest('.wide-box')) return // trong bảng: cả bảng đã vuốt ngang được
  box.classList.remove('math-scroll')
  if (box.dataset.size !== undefined) box.style.fontSize = box.dataset.size
  const room = roomFor(box)
  if (!(room > 40)) return // đang bị ẩn
  if (!box.classList.contains('math-wrap')) {
    if (unbreakableWidth(box) <= room + 1) return
    allowBreaks(box)
  }
  const need = unbreakableWidth(box)
  if (need <= room + 1) return
  if (box.dataset.size === undefined) box.dataset.size = box.style.fontSize
  const base = parseFloat(getComputedStyle(box).fontSize)
  box.style.fontSize = `${base * Math.max(MIN_SCALE, (room - 2) / need)}px`
  if (unbreakableWidth(box) > room + 1) box.classList.add('math-scroll')
}

/** Bảng rộng: đặt trong khung vuốt ngang được. */
function wrapTables(root: ParentNode) {
  root.querySelectorAll('table').forEach((table) => {
    if (table.closest('.wide-box')) return
    const outer = document.createElement('div')
    const inner = document.createElement('div')
    outer.className = 'wide-box'
    inner.className = 'wide-scroll'
    table.replaceWith(outer)
    outer.append(inner)
    inner.append(table)
  })
  root.querySelectorAll<HTMLElement>('.wide-scroll').forEach((s) => {
    s.parentElement?.classList.toggle('is-wide', s.scrollWidth > s.clientWidth + 1)
  })
}

export function fitContent(root: ParentNode) {
  wrapTables(root)
  root.querySelectorAll<HTMLElement>('mjx-container').forEach(fitOne)
}

let listening = false
/** Xoay ngang/dọc máy, hoặc phông chữ công thức vừa tải xong -> tính lại. */
export function watchScreen() {
  if (listening) return
  listening = true
  const refit = () => document.querySelectorAll('.math-html').forEach((el) => fitContent(el))
  let width = window.innerWidth
  let timer = 0
  window.addEventListener('resize', () => {
    if (window.innerWidth === width) return // thanh địa chỉ co giãn khi cuộn: bề rộng không đổi
    width = window.innerWidth
    clearTimeout(timer)
    timer = window.setTimeout(refit, 150)
  })
  document.fonts?.ready.then(refit).catch(() => undefined)
}

/** Chạm vào hình trong đề để xem to; vuốt để xem từng góc, chạm lần nữa để đóng. */
export function openImage(src: string) {
  const layer = document.createElement('div')
  layer.className = 'image-zoom'
  layer.setAttribute('role', 'dialog')
  layer.setAttribute('aria-label', 'Hình phóng to')
  const img = document.createElement('img')
  img.src = src
  img.alt = ''
  const close = document.createElement('button')
  close.type = 'button'
  close.textContent = '✕ Đóng'
  layer.append(img, close)
  const onKey = (e: KeyboardEvent) => e.key === 'Escape' && remove()
  const remove = () => {
    layer.remove()
    document.removeEventListener('keydown', onKey)
  }
  layer.addEventListener('click', remove)
  layer.addEventListener('contextmenu', (e) => e.preventDefault())
  document.addEventListener('keydown', onKey)
  document.body.append(layer)
  close.focus()
}
