/**
 * CÔNG THỨC EQUATION CỦA WORD (OMML) -> LaTeX
 * Chuyển từ web Phòng luyện đề (luyende-xuxu, js/tach_word.js). Chạy ngay trên trình duyệt, không cần máy chủ.
 */

const child = (e: Element | null, name: string): Element | null =>
  e ? Array.from(e.children).find((c) => c.localName === name) ?? null : null
const children = (e: Element, name: string) => Array.from(e.children).filter((c) => c.localName === name)
const attr = (e: Element | null, name: string): string | null =>
  e ? Array.from(e.attributes).find((a) => a.localName === name)?.value ?? null : null

const SYMBOLS: Record<string, string> = {
  '×': '\\times ', '·': '\\cdot ', '⋅': '\\cdot ', '∙': '\\cdot ', '÷': '\\div ', '±': '\\pm ', '∓': '\\mp ', '−': '-',
  '≤': '\\le ', '≥': '\\ge ', '⩽': '\\le ', '⩾': '\\ge ', '≠': '\\ne ', '≈': '\\approx ', '≡': '\\equiv ', '∼': '\\sim ',
  '∞': '\\infty ', '∈': '\\in ', '∉': '\\notin ', '⊂': '\\subset ', '⊄': '\\not\\subset ', '⊆': '\\subseteq ', '∪': '\\cup ',
  '∩': '\\cap ', '∖': '\\setminus ', '∅': '\\varnothing ', '∀': '\\forall ', '∃': '\\exists ', '∄': '\\nexists ',
  '→': '\\to ', '⇒': '\\Rightarrow ', '⇔': '\\Leftrightarrow ', '⊥': '\\perp ', '∥': '\\parallel ', '∣': '\\mid ',
  '∠': '\\angle ', '∆': '\\Delta ', '△': '\\triangle ', '°': '^\\circ ', '∘': '\\circ ', '…': '\\ldots ', '⋯': '\\cdots ', '⋮': '\\vdots ', '′': "'",
  'α': '\\alpha ', 'β': '\\beta ', 'γ': '\\gamma ', 'δ': '\\delta ', 'ε': '\\varepsilon ', 'ϵ': '\\epsilon ', 'η': '\\eta ',
  'θ': '\\theta ', 'λ': '\\lambda ', 'μ': '\\mu ', 'ν': '\\nu ', 'ξ': '\\xi ', 'π': '\\pi ', 'ρ': '\\rho ', 'σ': '\\sigma ',
  'τ': '\\tau ', 'φ': '\\varphi ', 'ϕ': '\\phi ', 'χ': '\\chi ', 'ψ': '\\psi ', 'ω': '\\omega ', 'Γ': '\\Gamma ', 'Δ': '\\Delta ',
  'Λ': '\\Lambda ', 'Π': '\\Pi ', 'Σ': '\\Sigma ', 'Φ': '\\Phi ', 'Ψ': '\\Psi ', 'Ω': '\\Omega ',
  'ℝ': '\\mathbb{R}', 'ℕ': '\\mathbb{N}', 'ℤ': '\\mathbb{Z}', 'ℚ': '\\mathbb{Q}', 'ℂ': '\\mathbb{C}',
  // "<" để nguyên sẽ bị trình duyệt hiểu là thẻ HTML ("a<b" mất nửa công thức)
  '<': '\\lt ', '>': '\\gt ', '{': '\\{', '}': '\\}', '%': '\\%', '#': '\\#', '$': '\\$', '_': '\\_', '\\': '\\setminus ',
  '&': '', // dấu canh hàng trong hệ phương trình
  '\u00a0': '\\ ', ' ': '\\ ', '\u2061': '', '\u200b': '', '\u2003': '\\quad ', '\u2002': '\\ ', '\u2009': '\\,', '\u2005': '\\ ',
}

const VI = 'À-ỹĐđ'
const VI_WORDS = new RegExp(`[A-Za-z${VI}]*[${VI}][A-Za-z${VI}]*(?:\\s+[A-Za-z${VI}]+)*|[\\s\\S]`, 'gu')
const HAS_VI = new RegExp(`[${VI}]`)

/** Ký tự toán -> lệnh LaTeX; cụm chữ tiếng Việt nằm trong công thức -> \text{...} */
function mathText(raw: string): string {
  const out: string[] = []
  for (const ch of raw) out.push(SYMBOLS[ch] !== undefined ? ch : ch.normalize('NFKC'))
  const t = out.join('').normalize('NFC')
  return (t.match(VI_WORDS) || [])
    .map((s) => (SYMBOLS[s] !== undefined ? SYMBOLS[s] : s.length > 1 || HAS_VI.test(s) ? `\\text{${s}}` : s))
    .join('')
    // gõ liền không qua mẫu hàm số: "cos2x", "sinx"
    .replace(/(?<![A-Za-z\\])(sin|cos|tan|cot|log|ln)(?=[\dxyt(\\ ]|$)/g, '\\$1 ')
}

const FUNCTIONS = new Set(['sin', 'cos', 'tan', 'cot', 'log', 'ln', 'lim', 'max', 'min', 'exp'])
const FENCES: Record<string, string> = {
  '{': '\\{', '}': '\\}', '‖': '\\|', '⟨': '\\langle ', '⟩': '\\rangle ', '〈': '\\langle ', '〉': '\\rangle ',
  '⌊': '\\lfloor ', '⌋': '\\rfloor ', '⌈': '\\lceil ', '⌉': '\\rceil ', '': '.',
}
const ACCENTS: Record<string, string> = {
  '\u20d7': '\\overrightarrow', '→': '\\overrightarrow', '\u0305': '\\overline', '¯': '\\overline', '\u0304': '\\overline',
  '\u0302': '\\widehat', '^': '\\widehat', '\u0303': '\\widetilde', '\u0307': '\\dot', '\u0308': '\\ddot',
}
const NARY: Record<string, string> = {
  '∫': '\\int', '∬': '\\iint', '∑': '\\sum\\limits', '∏': '\\prod\\limits', '⋃': '\\bigcup\\limits', '⋂': '\\bigcap\\limits',
}
const group = (s: string) => `{${s}}`

function convertAll(e: Element | null): string {
  return e ? Array.from(e.children).map(convert).join('') : ''
}

function convertRun(c: Element, prop: (n: string) => Element | null): string {
  const t = children(c, 't').map((x) => x.textContent || '').join('')
  const script = attr(prop('scr'), 'val')
  if (script === 'double-struck' || script === 'script') {
    const cmd = script === 'script' ? '\\mathcal' : '\\mathbb'
    return Array.from(t).map((z) => (/[A-Z]/.test(z) ? `${cmd}{${z}}` : mathText(z))).join('')
  }
  const word = t.trim()
  if (FUNCTIONS.has(word)) return `\\${word} `
  const upright = attr(prop('sty'), 'val') === 'p' || !!prop('nor')
  if (upright && new RegExp(`^[A-Za-z${VI}][A-Za-z${VI} ]*$`).test(word))
    return word.length === 1 ? `\\mathrm{${word}}` : `\\text{${t}}`
  return mathText(t)
}

function matrixRows(m: Element): string[][] {
  return children(m, 'mr').map((r) => children(r, 'e').map(convertAll))
}
const joinRows = (rows: string[][]) => rows.map((r) => r.join(' & ')).join(' \\\\ ')

function convert(c: Element): string {
  const part = (n: string) => convertAll(child(c, n))
  const prop = (n: string) => child(child(c, `${c.localName}Pr`), n)
  switch (c.localName) {
    case 'r':
      return convertRun(c, prop)
    case 'f': {
      const type = attr(prop('type'), 'val')
      if (type === 'noBar') return `\\genfrac{}{}{0pt}{}${group(part('num'))}${group(part('den'))}`
      return type === 'lin' ? `${part('num')}/${part('den')}` : `\\dfrac${group(part('num'))}${group(part('den'))}`
    }
    case 'sSup':
      return `${group(part('e'))}^${group(part('sup').replace(/^\^\\circ\s*$/, '\\circ '))}`
    case 'sSub':
      return `${group(part('e'))}_${group(part('sub'))}`
    case 'sSubSup':
      return `${group(part('e'))}_${group(part('sub'))}^${group(part('sup'))}`
    case 'sPre':
      return `{}_${group(part('sub'))}^${group(part('sup'))}${part('e')}`
    case 'rad': {
      const deg = part('deg').trim()
      return `\\sqrt${deg ? `[${deg}]` : ''}${group(part('e'))}`
    }
    case 'nary': {
      const sub = part('sub')
      const sup = part('sup')
      const op = NARY[attr(prop('chr'), 'val') || '∫'] || '\\int'
      return `${op}${sub ? '_' + group(sub) : ''}${sup ? '^' + group(sup) : ''} ${part('e')}`
    }
    case 'd': {
      const val = (n: string, fallback: string) => (prop(n) ? attr(prop(n), 'val') || '' : fallback)
      const open = val('begChr', '(')
      const close = val('endChr', ')')
      const cells = children(c, 'e')
      let body = cells.map(convertAll).join(val('sepChr', '|'))
      // Hệ phương trình / hệ bất phương trình soạn bằng ma trận sau dấu "{": canh trái các dòng
      const only = cells.length === 1 && cells[0].children.length === 1 ? cells[0].children[0] : null
      if (only?.localName === 'm' && close === '') {
        const rows = matrixRows(only)
        body = `\\begin{array}{${'l'.repeat(Math.max(1, ...rows.map((r) => r.length)))}}${joinRows(rows)}\\end{array}`
      }
      return `\\left${FENCES[open] ?? open}${body}\\right${FENCES[close] ?? close}`
    }
    case 'func': {
      const name = part('fName').trim()
      return `${FUNCTIONS.has(name) ? `\\${name} ` : /^[\\{]/.test(name) ? `${name} ` : `\\operatorname${group(name)}`}${part('e')}`
    }
    case 'limLow': {
      const e = part('e').trim().replace(/^\\/, '')
      return `${/^(lim|max|min)$/.test(e) ? `\\${e}` : `\\mathop${group(part('e'))}`}\\limits_${group(part('lim'))}`
    }
    case 'limUpp':
      return `\\overset${group(part('lim'))}${group(part('e'))}`
    case 'acc': {
      const mark = attr(prop('chr'), 'val') || '\u0302'
      const e = part('e').trim()
      if (mark === '⏜') return `\\overset{\\frown}${group(e)}`
      const cmd = ACCENTS[mark] || '\\widehat'
      const single = /^(?:[a-zA-Z]|\\[a-z]+|\\mathrm\{[a-zA-Z]\})$/.test(e)
      return (cmd === '\\overrightarrow' && single ? '\\vec' : cmd) + group(e)
    }
    case 'bar':
      return (attr(prop('pos'), 'val') === 'top' ? '\\overline' : '\\underline') + group(part('e'))
    case 'groupChr': {
      const mark = attr(prop('chr'), 'val')
      const top = attr(prop('pos'), 'val') === 'top'
      if (mark === '⏜') return `\\overset{\\frown}${group(part('e'))}`
      return (mark === '→' ? '\\overrightarrow' : top ? '\\overbrace' : '\\underbrace') + group(part('e'))
    }
    case 'm':
      return `\\begin{matrix}${joinRows(matrixRows(c))}\\end{matrix}`
    case 'eqArr':
      return `\\begin{array}{l}${children(c, 'e').map(convertAll).join(' \\\\ ')}\\end{array}`
    case 'borderBox':
      return `\\boxed${group(part('e'))}`
    case 'box':
    case 'phant':
      return part('e')
    default:
      return c.localName.endsWith('Pr') ? '' : convertAll(c) // oMath, e, w:ins, w:sdt...
  }
}

const OMATH_RE = /<m:oMath(?:\s[^>]*)?>[\s\S]*?<\/m:oMath>/g
const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * Thay mỗi công thức Equation trong document.xml bằng một run chữ chứa $LaTeX$, để phần tách câu
 * phía sau xử lý y như công thức LaTeX gõ tay. File không có Equation -> trả lại nguyên văn.
 */
export function replaceOmmlWithLatex(documentXml: string): { xml: string; total: number; failed: number } {
  const found = documentXml.match(OMATH_RE)
  if (!found) return { xml: documentXml, total: 0, failed: 0 }
  const rootTag = documentXml.match(/<w:document\b[^>]*>/)?.[0]
  const doc = rootTag ? new DOMParser().parseFromString(`${rootTag}${found.join('')}</w:document>`, 'application/xml') : null
  const nodes = doc ? Array.from(doc.documentElement.children) : []
  if (!doc || doc.getElementsByTagName('parsererror').length > 0 || nodes.length !== found.length)
    return { xml: documentXml, total: found.length, failed: found.length }

  let i = 0
  let failed = 0
  const xml = documentXml.replace(OMATH_RE, () => {
    // Dấu phẩy thập phân: 0,25 -> 0{,}25 (LaTeX không chèn khoảng trắng sau dấu phẩy)
    const latex = convertAll(nodes[i++]).trim().replace(/(\d),(?=\d)/g, '$1{,}')
    if (!latex) {
      failed++
      return ''
    }
    return `<w:r><w:t xml:space="preserve">$${escapeXml(latex)}$</w:t></w:r>`
  })
  return { xml, total: found.length, failed }
}
