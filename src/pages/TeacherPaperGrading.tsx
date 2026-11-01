import { FormEvent, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient'
import { useAuth } from '../context/AuthContext'
import { DEFAULT_CONFIG, PaperConfig } from '../utils/omr'

interface BatchRow {
  id: string
  title: string
  class_id: string | null
  config: PaperConfig
  created_at: string
}

interface ClassLite {
  id: string
  class_name: string
}

/** Danh sách đợt chấm phiếu giấy + tạo đợt mới */
export default function TeacherPaperGrading() {
  const { teacher } = useAuth()
  const navigate = useNavigate()
  const [batches, setBatches] = useState<BatchRow[]>([])
  const [classes, setClasses] = useState<ClassLite[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [title, setTitle] = useState('')
  const [classId, setClassId] = useState('')
  const [cfg, setCfg] = useState<PaperConfig>(DEFAULT_CONFIG)
  const [saving, setSaving] = useState(false)

  async function load() {
    if (!teacher) return
    setLoading(true)
    const [b, c] = await Promise.all([
      supabase.from('paper_batches').select('id, title, class_id, config, created_at').order('created_at', { ascending: false }),
      supabase.from('classes').select('id, class_name').eq('teacher_id', teacher.id).order('class_name'),
    ])
    if (b.error) setError(b.error.message.includes('paper_batches') ? 'Chưa tạo bảng dữ liệu: hãy chạy file supabase/schema_paper_grading.sql trong Supabase.' : b.error.message)
    setBatches((b.data as BatchRow[]) || [])
    setClasses((c.data as ClassLite[]) || [])
    setLoading(false)
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teacher])

  const num = (k: keyof PaperConfig, v: string) => setCfg((c) => ({ ...c, [k]: Number(v) }))

  async function create(e: FormEvent) {
    e.preventDefault()
    setError('')
    const ints: (keyof PaperConfig)[] = ['n1', 'n2', 'n3']
    for (const k of ints) {
      const v = cfg[k] as number
      if (!Number.isInteger(v) || v < 0) return setError('Số câu mỗi phần phải là số nguyên không âm.')
    }
    if (cfg.n1 > 50 || cfg.n2 > 10 || cfg.n3 > 20) return setError('Tối đa 50 câu Phần 1, 10 câu Phần 2, 20 câu Phần 3.')
    if (cfg.n1 + cfg.n2 + cfg.n3 === 0) return setError('Đề phải có ít nhất 1 câu.')
    for (const k of ['p1', 'p2', 'p3'] as (keyof PaperConfig)[]) {
      const v = cfg[k] as number
      if (!Number.isFinite(v) || v < 0) return setError('Điểm mỗi câu phải là số không âm.')
    }
    setSaving(true)
    const { data, error: err } = await supabase
      .from('paper_batches')
      .insert({ title: title.trim(), class_id: classId || null, config: cfg, teacher_id: teacher!.id })
      .select('id')
      .single()
    setSaving(false)
    if (err) return setError(err.message)
    navigate(`/teacher/paper-grading/${data.id}`)
  }

  async function remove(b: BatchRow) {
    if (!confirm(`Xoá đợt chấm "${b.title}" cùng toàn bộ đáp án và phiếu đã chấm?`)) return
    const { error: err } = await supabase.from('paper_batches').delete().eq('id', b.id)
    if (err) return alert(err.message)
    load()
  }

  const max = cfg.n1 * cfg.p1 + cfg.n2 * cfg.p2 + cfg.n3 * cfg.p3

  return (
    <div className="container">
      <h1>📷 Chấm phiếu trả lời giấy</h1>
      <p style={{ color: 'var(--muted)' }}>
        Chụp ảnh, scan hoặc bật camera để máy đọc phiếu viết tay và chấm điểm. Phần 2 nhận cả "Đ/S" và "Đúng/Sai".{' '}
        <a href="/templates/mau-phieu-tra-loi.docx" download>
          Tải mẫu phiếu trả lời (Word)
        </a>
      </p>

      <div className="card">
        <h2>Tạo đợt chấm mới</h2>
        <form onSubmit={create}>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ flex: 2, minWidth: 220 }}>
              <label>Tên đợt chấm</label>
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="VD: Kiểm tra giữa kì I – 12A1" required />
            </div>
            <div style={{ flex: 1, minWidth: 180 }}>
              <label>Lớp (để máy khớp họ tên)</label>
              <select value={classId} onChange={(e) => setClassId(e.target.value)}>
                <option value="">— Không gắn lớp —</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.class_name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginTop: 4 }}>
            <div>
              <label>Phần 1 – số câu</label>
              <input type="number" min={0} value={cfg.n1} onChange={(e) => num('n1', e.target.value)} />
            </div>
            <div>
              <label>Phần 1 – điểm/câu</label>
              <input type="number" step="0.05" min={0} value={cfg.p1} onChange={(e) => num('p1', e.target.value)} />
            </div>
            <div>
              <label>Phần 2 – số câu</label>
              <input type="number" min={0} value={cfg.n2} onChange={(e) => num('n2', e.target.value)} />
            </div>
            <div>
              <label>Phần 2 – điểm tối đa/câu</label>
              <input type="number" step="0.05" min={0} value={cfg.p2} onChange={(e) => num('p2', e.target.value)} />
            </div>
            <div>
              <label>Phần 3 – số câu</label>
              <input type="number" min={0} value={cfg.n3} onChange={(e) => num('n3', e.target.value)} />
            </div>
            <div>
              <label>Phần 3 – điểm/câu</label>
              <input type="number" step="0.05" min={0} value={cfg.p3} onChange={(e) => num('p3', e.target.value)} />
            </div>
          </div>
          <label>Cách tính điểm Phần 2</label>
          <select value={cfg.tfMethod} onChange={(e) => setCfg((c) => ({ ...c, tfMethod: e.target.value as PaperConfig['tfMethod'] }))}>
            <option value="ministry_partial">Theo Bộ GDĐT: đúng 1 ý = 10%, 2 ý = 25%, 3 ý = 50%, 4 ý = 100% điểm câu</option>
            <option value="equal_split">Chia đều: mỗi ý đúng = 25% điểm câu</option>
          </select>
          <p style={{ margin: '6px 0 12px' }}>
            Tổng điểm tối đa: <b>{Math.round(max * 100) / 100}</b>
            {Math.abs(max - 10) > 1e-9 && <span className="badge warn" style={{ marginLeft: 8 }}>Chưa phải thang 10</span>}
          </p>
          <button className="btn" type="submit" disabled={saving}>
            {saving ? 'Đang tạo…' : 'Tạo đợt chấm'}
          </button>
        </form>
        {error && <p style={{ color: 'var(--danger)', whiteSpace: 'pre-line' }}>{error}</p>}
      </div>

      <div className="card">
        <h2>Các đợt chấm</h2>
        {loading ? (
          <p>Đang tải…</p>
        ) : (
          <table className="list">
            <thead>
              <tr>
                <th>Tên đợt</th>
                <th>Lớp</th>
                <th>Cấu trúc</th>
                <th>Ngày tạo</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {batches.map((b) => (
                <tr key={b.id}>
                  <td>
                    <Link to={`/teacher/paper-grading/${b.id}`}>{b.title}</Link>
                  </td>
                  <td>{classes.find((c) => c.id === b.class_id)?.class_name || '—'}</td>
                  <td>
                    {b.config.n1} – {b.config.n2} – {b.config.n3}
                  </td>
                  <td>{new Date(b.created_at).toLocaleDateString('vi-VN')}</td>
                  <td>
                    <Link to={`/teacher/paper-grading/${b.id}`} style={{ marginRight: 12 }}>
                      Mở →
                    </Link>
                    <button className="btn danger" style={{ padding: '3px 10px', fontSize: 12 }} onClick={() => remove(b)}>
                      Xoá
                    </button>
                  </td>
                </tr>
              ))}
              {batches.length === 0 && (
                <tr>
                  <td colSpan={5} style={{ color: 'var(--muted)' }}>
                    Chưa có đợt chấm nào.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
