import { supabase } from '../lib/supabaseClient'

/** public: ai có link cũng xem được · private: Google đòi đăng nhập/xin quyền · missing: file đã xoá */
export type LinkStatus = 'public' | 'private' | 'missing' | 'unknown'

export function isGoogleLink(link: string | null | undefined): link is string {
  try {
    return ['drive.google.com', 'docs.google.com'].includes(new URL(link || '').hostname)
  } catch {
    return false
  }
}

/** Kiểm tra các link Google Drive/Docs như một người CHƯA đăng nhập. Lỗi mạng -> bỏ qua, không chặn giáo viên. */
export async function checkGoogleLinks(links: (string | null | undefined)[]): Promise<Record<string, LinkStatus>> {
  const list = [...new Set(links.filter(isGoogleLink))]
  const out: Record<string, LinkStatus> = {}
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) return out
  for (let i = 0; i < list.length; i += 20) {
    try {
      const r = await fetch('/api/check-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ links: list.slice(i, i + 20) }),
      })
      if (r.ok) Object.assign(out, ((await r.json()) as { results: Record<string, LinkStatus> }).results)
    } catch (e) {
      console.error('check-link', e)
    }
  }
  return out
}
