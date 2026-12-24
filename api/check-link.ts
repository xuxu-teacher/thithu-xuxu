/**
 * Vercel Serverless Function — kiểm tra link Google Drive/Docs đã mở "Bất kỳ ai có đường liên kết" chưa.
 * Mở link như một người CHƯA đăng nhập: bị chuyển sang accounts.google.com nghĩa là học sinh sẽ gặp
 * trang "Bạn cần có quyền truy cập". Chỉ giáo viên đã đăng nhập được gọi; chỉ nhận link của Google.
 *
 * Body JSON: { links: string[] } (tối đa 20) -> { results: { [link]: 'public'|'private'|'missing'|'unknown' } }
 */
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Req = { method?: string; headers: Record<string, string | string[] | undefined>; body?: any }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Res = { status: (code: number) => Res; json: (data: any) => void }
type LinkStatus = 'public' | 'private' | 'missing' | 'unknown'

const HOSTS = new Set(['drive.google.com', 'docs.google.com'])

export async function checkOne(link: string): Promise<LinkStatus> {
  try {
    let url = new URL(link)
    for (let hop = 0; hop < 5; hop++) {
      if (url.hostname === 'accounts.google.com') return 'private'
      if (url.protocol !== 'https:' || !HOSTS.has(url.hostname)) return 'unknown'
      const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(8000) })
      await r.body?.cancel()
      if (r.status === 401 || r.status === 403) return 'private'
      if (r.status === 404 || r.status === 410) return 'missing'
      if (r.status === 200) return 'public'
      const next = r.headers.get('location')
      if (r.status < 300 || r.status >= 400 || !next) return 'unknown'
      url = new URL(next, url)
    }
  } catch {
    /* link sai định dạng, hết giờ... */
  }
  return 'unknown'
}

export default async function handler(req: Req, res: Res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Chỉ nhận POST.' })
  const auth = req.headers.authorization
  const base = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').replace(/\/+$/, '')
  const key = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (typeof auth !== 'string' || !auth.startsWith('Bearer '))
    return res.status(401).json({ error: 'Cần đăng nhập tài khoản giáo viên.' })
  try {
    const u = await fetch(`${base}/auth/v1/user`, { headers: { apikey: key, Authorization: auth } })
    if (!u.ok) return res.status(401).json({ error: 'Phiên đăng nhập hết hạn.' })
  } catch {
    return res.status(500).json({ error: 'Không kiểm tra được phiên đăng nhập.' })
  }
  const links: unknown = req.body?.links
  if (!Array.isArray(links) || links.length > 20 || links.some((l) => typeof l !== 'string'))
    return res.status(400).json({ error: 'Cần danh sách tối đa 20 link.' })
  const pairs = await Promise.all((links as string[]).map(async (l) => [l, await checkOne(l)] as const))
  return res.status(200).json({ results: Object.fromEntries(pairs) })
}
