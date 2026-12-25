/**
 * Tải file về máy. Tách khỏi examPdf.ts để trang học sinh không phải tải kèm
 * thư viện tạo PDF (jsPDF, html2canvas).
 */

export function fileExt(nameOrUrl: string): string {
  const m = (nameOrUrl || '').split('?')[0].match(/\.([a-z0-9]+)$/i)
  return m ? m[1].toLowerCase() : 'pdf'
}

/** Học sinh: tải file về máy (tên file theo tên đề, giữ đuôi .pdf/.docx của file gốc). */
export async function downloadPdfFromUrl(url: string, fileName: string) {
  try {
    const res = await fetch(url)
    if (!res.ok) throw new Error(String(res.status))
    const blob = await res.blob()
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${fileName.replace(/[\\/:*?"<>|]/g, '').trim() || 'de-thi'}.${fileExt(url)}`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  } catch {
    window.open(url, '_blank', 'noopener')
  }
}
