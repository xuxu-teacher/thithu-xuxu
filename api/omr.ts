/**
 * Vercel Serverless Function: ĐỌC PHIẾU TRẢ LỜI VIẾT TAY (chấm phiếu giấy).
 * Nhận 1 ảnh phiếu (JPEG base64), gọi AI đọc chữ viết tay, trả JSON thô.
 * Việc chuẩn hoá + chấm điểm làm ở trình duyệt (src/utils/omr.ts) để giáo viên rà lại.
 *
 * Dùng chung biến môi trường với api/gemini.ts:
 *   GEMINI_API_KEY, GEMINI_MODELS (tuỳ chọn), ANTHROPIC_API_KEY (tuỳ chọn), CLAUDE_MODEL (tuỳ chọn)
 *   OMR_MODELS (tuỳ chọn) – danh sách model riêng cho chấm phiếu, ưu tiên hơn GEMINI_MODELS
 *
 * Body: { image: base64, mode: 'key'|'sheet', n1, n2, n3, modelOffset?: number }
 *   modelOffset = 1: bắt đầu từ model thứ hai trong danh sách (dùng cho lần đọc đối chiếu)
 * Trả về: { data, provider, model }
 */

const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env

const DEFAULT_GEMINI_MODELS = ['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash']
const DEFAULT_CLAUDE_MODEL = 'claude-haiku-4-5-20251001'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Req = { method?: string; headers: Record<string, string | string[] | undefined>; body?: any }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Res = { status: (code: number) => Res; json: (data: any) => void; setHeader: (k: string, v: string) => void }

interface AiAttempt {
  ok: boolean
  text?: string
  status?: number
  error?: string
}

async function verifyTeacher(authHeader: string | undefined): Promise<boolean> {
  const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL
  const anon = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY
  if (!url || !anon || !authHeader?.startsWith('Bearer ')) return false
  const r = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: authHeader } })
  return r.ok
}

function systemPrompt(n1: number, n2: number, n3: number, mode: 'key' | 'sheet'): string {
  const who = mode === 'key' ? 'giáo viên ghi ĐÁP ÁN' : 'học sinh ghi BÀI LÀM'
  return `Bạn là máy đọc phiếu trả lời trắc nghiệm môn Toán (đề thi THPT Việt Nam), chữ ${who} viết tay bằng bút.
Nhiệm vụ DUY NHẤT: chép lại CHÍNH XÁC những gì được viết trong từng ô. KHÔNG giải toán, KHÔNG đoán đáp án đúng, KHÔNG tự sửa.

CẤU TRÚC PHIẾU (từ trên xuống)
- Phần đầu (nếu có): Họ và tên, Lớp, Mã đề (viết tay).
- "Phần 1": bảng 2 hàng × ${n1} cột. Hàng trên in sẵn "Câu 1" … "Câu ${n1}"; hàng dưới là chữ cái viết tay A, B, C hoặc D.
- "Phần 2": bảng có ${n2} cột "Câu 1" … "Câu ${n2}". Dưới hàng tiêu đề có 4 hàng, TỪ TRÊN XUỐNG lần lượt là ý a), b), c), d) (có thể có hoặc không có cột nhãn a, b, c, d bên trái).
  Mỗi ô ghi "Đ" hoặc "S", hoặc ghi đầy đủ "Đúng" hoặc "Sai". Chữ Đ viết tay thường có nét gạch ngang, dễ nhìn giống D hoặc A; chữ S viết tay dễ nhìn giống số 5 hoặc chữ s thường.
- "Phần 3": bảng 2 hàng × ${n3} cột "Câu 1" … "Câu ${n3}"; hàng dưới là đáp số viết tay (số nguyên hoặc số thập phân, có thể có dấu trừ "-" và dấu phẩy ",").

QUY TẮC ĐỌC
1. Xác định ô theo KẺ BẢNG và cột "Câu …". Chữ viết lệch, tràn qua đường kẻ hoặc nằm giữa hai hàng: gán vào ô mà phần lớn nét chữ nằm trong, và đưa ô đó vào "uncertain".
2. Ô trống, chỉ có vết bẩn/chấm mực: ghi "" (chuỗi rỗng). Không bao giờ tự điền.
3. Có gạch xoá rồi viết lại: lấy chữ viết sau cùng (chữ không bị gạch). Nếu không phân biệt được chữ nào là chữ cuối, hoặc trong ô có hai đáp án: chép chữ dễ thấy nhất và đưa ô vào "uncertain".
4. Phần 1: ghi đúng một chữ cái in hoa "A"/"B"/"C"/"D".
5. Phần 2: chép đúng như viết: "Đ", "S", "Đúng" hoặc "Sai". Không đổi sang true/false.
6. Phần 3: chép nguyên đáp số, giữ dấu "-" và dấu "," ; không làm tròn, không đổi dấu phẩy thành dấu chấm. Chú ý phân biệt 1 và 7, 4 và 9, 0 và 6, 5 và S, dấu trừ và nét gạch chân.
7. Mọi ô bạn không chắc chắn ≥ 95% đều phải có trong "uncertain", ghi theo mã: "P1.<câu>", "P2.<câu><ý>" (ví dụ "P2.3b"), "P3.<câu>".
8. Không đọc được Họ tên/Lớp/Mã đề thì để "".
9. Ảnh có thể chụp nghiêng, lệch sáng, có bàn phím hay giấy khác lọt vào khung: chỉ đọc phiếu trả lời chính.

CHỈ TRẢ VỀ JSON đúng dạng sau (mảng p1 có đúng ${n1} phần tử, p2 có đúng ${n2} mảng con, mỗi mảng con 4 phần tử theo thứ tự a,b,c,d; p3 có đúng ${n3} phần tử):
{"ho_ten":"","lop":"","ma_de":"","p1":["A",...],"p2":[["Đ","S","Đúng",""],...],"p3":["-1",...],"uncertain":["P1.9"],"ghi_chu":""}`
}

async function geminiRequest(model: string, apiKey: string, system: string, image: string, highRes: boolean) {
  const generationConfig: Record<string, unknown> = { temperature: 0, responseMimeType: 'application/json' }
  // Độ phân giải ảnh cao giúp đọc ô chữ viết tay nhỏ (model cũ không hỗ trợ -> gọi lại không có tham số)
  if (highRes) generationConfig.mediaResolution = 'MEDIA_RESOLUTION_HIGH'
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [
        {
          role: 'user',
          parts: [{ inline_data: { mime_type: 'image/jpeg', data: image } }, { text: 'Đọc phiếu trả lời trong ảnh và trả JSON.' }],
        },
      ],
      generationConfig,
    }),
  })
  const data = await r.json().catch(() => null)
  return { r, data }
}

async function callGemini(model: string, apiKey: string, system: string, image: string): Promise<AiAttempt> {
  let { r, data } = await geminiRequest(model, apiKey, system, image, true)
  if (r.status === 400) ({ r, data } = await geminiRequest(model, apiKey, system, image, false))
  if (!r.ok) return { ok: false, status: r.status, error: data?.error?.message || `HTTP ${r.status}` }
  return extractGemini(data)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractGemini(data: any): AiAttempt {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const out: any[] = data?.candidates?.[0]?.content?.parts || []
  const text = out
    .filter((x) => !x.thought)
    .map((x) => x.text || '')
    .join('')
  return text ? { ok: true, text } : { ok: false, status: 502, error: 'Gemini không trả về nội dung.' }
}

async function callClaude(model: string, apiKey: string, system: string, image: string): Promise<AiAttempt> {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model,
      max_tokens: 2000,
      temperature: 0,
      system,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } },
            { type: 'text', text: 'Đọc phiếu trả lời trong ảnh. Chỉ trả về JSON, không giải thích, không markdown.' },
          ],
        },
      ],
    }),
  })
  const data = await r.json().catch(() => null)
  if (!r.ok) return { ok: false, status: r.status, error: data?.error?.message || `HTTP ${r.status}` }
  const text = (data?.content ?? [])
    .map((b: { type: string; text?: string }) => (b.type === 'text' ? b.text : ''))
    .join('')
  return text ? { ok: true, text } : { ok: false, status: 502, error: 'Claude không trả về nội dung.' }
}

function shouldFallback(a: AiAttempt): boolean {
  return a.status === 429 || a.status === 404 || (a.status !== undefined && a.status >= 500) || /quota|not found|overloaded/i.test(a.error || '')
}

/** Bóc JSON từ câu trả lời (phòng khi AI bọc trong ```json ... ```) */
function parseJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  try {
    return JSON.parse(t)
  } catch {
    const s = t.indexOf('{')
    const e = t.lastIndexOf('}')
    if (s >= 0 && e > s) return JSON.parse(t.slice(s, e + 1))
    throw new Error('AI trả về không đúng định dạng JSON.')
  }
}

function clampInt(v: unknown, def: number, min: number, max: number): number {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def
}

export default async function handler(req: Req, res: Res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).json({ error: 'Chỉ hỗ trợ POST.' })

  const auth = req.headers['authorization']
  if (!(await verifyTeacher(Array.isArray(auth) ? auth[0] : auth)))
    return res.status(401).json({ error: 'Cần đăng nhập tài khoản giáo viên.' })

  let body
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body
  } catch {
    return res.status(400).json({ error: 'Yêu cầu không hợp lệ.' })
  }
  const image = typeof body?.image === 'string' ? body.image : ''
  if (image.length < 1000) return res.status(400).json({ error: 'Thiếu ảnh phiếu.' })
  const mode: 'key' | 'sheet' = body?.mode === 'key' ? 'key' : 'sheet'
  const n1 = clampInt(body?.n1, 12, 0, 50)
  const n2 = clampInt(body?.n2, 4, 0, 10)
  const n3 = clampInt(body?.n3, 6, 0, 20)
  const offset = clampInt(body?.modelOffset, 0, 0, 10)
  const system = systemPrompt(n1, n2, n3, mode)

  const geminiKey = env.GEMINI_API_KEY
  const claudeKey = env.ANTHROPIC_API_KEY
  if (!geminiKey && !claudeKey)
    return res.status(500).json({ error: 'Máy chủ chưa cấu hình GEMINI_API_KEY hoặc ANTHROPIC_API_KEY trên Vercel.' })

  const log: string[] = []
  let quotaHit = false

  if (geminiKey) {
    const list = (env.OMR_MODELS || env.GEMINI_MODELS || '').split(',').map((s) => s.trim()).filter(Boolean)
    const base = list.length ? list : DEFAULT_GEMINI_MODELS
    // Xoay vòng danh sách theo offset: lần đọc đối chiếu dùng model khác lần đọc chính
    const models = base.slice(offset % base.length).concat(base.slice(0, offset % base.length))
    for (const model of models) {
      const a = await callGemini(model, geminiKey, system, image)
      if (a.ok) {
        try {
          return res.status(200).json({ data: parseJson(a.text || ''), provider: 'gemini', model })
        } catch (e) {
          log.push(`${model}: ${(e as Error).message}`)
          continue
        }
      }
      if (a.status === 429) quotaHit = true
      log.push(`${model}: ${a.status} ${(a.error || '').slice(0, 120)}`)
      if (!shouldFallback(a)) break
    }
  }

  if (claudeKey) {
    const model = env.CLAUDE_MODEL || DEFAULT_CLAUDE_MODEL
    const a = await callClaude(model, claudeKey, system, image)
    if (a.ok) {
      try {
        return res.status(200).json({ data: parseJson(a.text || ''), provider: 'claude', model })
      } catch (e) {
        log.push(`${model}: ${(e as Error).message}`)
      }
    } else log.push(`${model}: ${a.status} ${(a.error || '').slice(0, 120)}`)
  }

  const msg = quotaHit
    ? 'Đã hết lượt AI miễn phí trong ngày (Gemini). Hạn mức tự làm mới lúc khoảng 14–15 giờ chiều (giờ Việt Nam).'
    : 'Không đọc được phiếu bằng AI.'
  return res.status(502).json({ error: `${msg}\nChi tiết: ${log.join(' | ')}` })
}
