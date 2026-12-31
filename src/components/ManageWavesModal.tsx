import { FormEvent, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { Exam } from '../types'
import { CATEGORIES, ExamCategory, categoryLabel, categoryOf, saveExamCategory } from '../utils/examCategory'
import Modal from './Modal'

interface Row {
  wave: string
  open: string
  close: string
  category: ExamCategory | ''
}

/** ISO -> giá trị của <input type="datetime-local"> theo giờ máy. */
function toLocal(iso: string): string {
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

const toRow = (e: Exam): Row => ({
  wave: String(e.wave_number),
  open: toLocal(e.open_at),
  close: toLocal(e.close_at),
  category: (e.category as ExamCategory) || '',
})

/** Sửa nhanh số đợt, giờ mở/đóng cổng và chuyên mục của mọi đề trong lớp. Chỉ lưu những ô đã đổi. */
export default function ManageWavesModal({ exams, onClose, onSaved }: { exams: Exam[]; onClose: () => void; onSaved: () => void }) {
  const [list] = useState(exams)
  const [rows, setRows] = useState<Record<string, Row>>(() => Object.fromEntries(exams.map((e) => [e.id, toRow(e)])))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const patch = (id: string, p: Partial<Row>) => setRows((r) => ({ ...r, [id]: { ...r[id], ...p } }))
  const changed = list.filter((e) => JSON.stringify(rows[e.id]) !== JSON.stringify(toRow(e)))

  async function handleSave(ev: FormEvent) {
    ev.preventDefault()
    setError(null)
    for (const e of changed) {
      const r = rows[e.id]
      if (!(new Date(r.close).getTime() > new Date(r.open).getTime()))
        return setError(`"${e.title}": giờ đóng cổng phải sau giờ mở cổng.`)
    }
    setSaving(true)
    const problems: string[] = []
    for (const e of changed) {
      const r = rows[e.id]
      const before = toRow(e)
      const update = {
        ...(r.wave !== before.wave ? { wave_number: Number(r.wave) } : {}),
        ...(r.open !== before.open ? { open_at: new Date(r.open).toISOString() } : {}),
        ...(r.close !== before.close ? { close_at: new Date(r.close).toISOString() } : {}),
      }
      if (Object.keys(update).length) {
        const { error: err } = await supabase.from('exams').update(update).eq('id', e.id)
        if (err) problems.push(`"${e.title}": ${err.message}`)
      }
      if (r.category !== before.category) {
        const warn = await saveExamCategory('exams', e.id, r.category || null, e.chapter_label || '')
        if (warn && !problems.includes(warn)) problems.push(warn)
      }
    }
    setSaving(false)
    onSaved()
    if (problems.length) setError(problems.join('\n'))
    else onClose()
  }

  return (
    <Modal title="Quản lý đợt thi" onClose={onClose} wide>
      <form onSubmit={handleSave}>
        <p>Đổi số đợt sẽ ảnh hưởng điều kiện "phải làm đợt trước mới được thi đợt sau".</p>
        <div className="wave-list">
          {list.map((e) => {
            const r = rows[e.id]
            return (
              <fieldset key={e.id} className="wave-row">
                <legend>{e.title}</legend>
                <label>Đợt<input type="number" min={1} required value={r.wave} onChange={(x) => patch(e.id, { wave: x.target.value })} /></label>
                <label>Mở cổng<input type="datetime-local" required value={r.open} onChange={(x) => patch(e.id, { open: x.target.value })} /></label>
                <label>Đóng cổng<input type="datetime-local" required value={r.close} onChange={(x) => patch(e.id, { close: x.target.value })} /></label>
                <label>
                  Chuyên mục
                  <select value={r.category} onChange={(x) => patch(e.id, { category: x.target.value as ExamCategory | '' })}>
                    <option value="">Theo tên: {categoryLabel(categoryOf({ title: e.title }))}</option>
                    {CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </select>
                </label>
              </fieldset>
            )
          })}
        </div>
        {error && <p style={{ color: 'var(--danger)', whiteSpace: 'pre-line' }}>{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn secondary" onClick={onClose}>Hủy</button>
          <button type="submit" className="btn" disabled={saving || changed.length === 0}>
            {saving ? 'Đang lưu...' : changed.length ? `Lưu ${changed.length} đề đã sửa` : 'Chưa có thay đổi'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
