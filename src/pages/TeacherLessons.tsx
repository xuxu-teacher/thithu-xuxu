import { FormEvent, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient'
import { useAuth } from '../context/AuthContext'
import { Chapter, Lesson } from '../types'
import { LinkStatus, checkGoogleLinks } from '../utils/checkLinks'
import { uploadLessonFile } from '../utils/uploadLessonFile'

export default function TeacherLessons() {
  const { teacher } = useAuth()
  const [grade, setGrade] = useState('10')
  const [chapters, setChapters] = useState<Chapter[]>([])
  const [lessonsByChapter, setLessonsByChapter] = useState<Record<string, Lesson[]>>({})

  const [newChapterTitle, setNewChapterTitle] = useState('')
  const [newLessonTitle, setNewLessonTitle] = useState<Record<string, string>>({})
  const [newLessonLink, setNewLessonLink] = useState<Record<string, string>>({})
  const [newExamFileLink, setNewExamFileLink] = useState<Record<string, string>>({})
  const [newSolutionFileLink, setNewSolutionFileLink] = useState<Record<string, string>>({})
  const [uploadingField, setUploadingField] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Trạng thái chia sẻ của các link Google Drive (kiểm tra như học sinh chưa đăng nhập)
  const [linkStatus, setLinkStatus] = useState<Record<string, LinkStatus>>({})
  const [checking, setChecking] = useState(false)

  async function runLinkCheck(list: Lesson[]) {
    setChecking(true)
    const r = await checkGoogleLinks(list.flatMap((l) => [l.link, l.exam_file_link, l.solution_file_link]))
    setLinkStatus((p) => ({ ...p, ...r }))
    setChecking(false)
  }

  const allLessons = Object.values(lessonsByChapter).flat()
  const blocked = allLessons.flatMap((l) =>
    [
      { what: 'Bài giảng', url: l.link },
      { what: 'Đề', url: l.exam_file_link },
      { what: 'Lời giải', url: l.solution_file_link },
    ]
      .filter((x) => x.url && (linkStatus[x.url] === 'private' || linkStatus[x.url] === 'missing'))
      .map((x) => ({ key: `${l.id}:${x.what}`, lesson: l.title, what: x.what, url: x.url!, status: linkStatus[x.url!] })),
  )

  async function loadChapters() {
    const { data: ch } = await supabase
      .from('chapters')
      .select('*')
      .eq('teacher_id', teacher!.id)
      .eq('grade', grade)
      .order('order_index')
    const chapterList = (ch as Chapter[]) || []
    setChapters(chapterList)

    if (chapterList.length > 0) {
      const { data: ls } = await supabase
        .from('lessons')
        .select('*')
        .in('chapter_id', chapterList.map((c) => c.id))
        .order('order_index')
      const grouped: Record<string, Lesson[]> = {}
      for (const l of (ls as Lesson[]) || []) {
        if (!grouped[l.chapter_id]) grouped[l.chapter_id] = []
        grouped[l.chapter_id].push(l)
      }
      setLessonsByChapter(grouped)
      runLinkCheck((ls as Lesson[]) || [])
    } else {
      setLessonsByChapter({})
    }
  }

  useEffect(() => {
    loadChapters()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grade])

  async function handleAddChapter(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!newChapterTitle.trim()) return
    const { error } = await supabase.from('chapters').insert({
      teacher_id: teacher!.id,
      grade,
      title: newChapterTitle.trim(),
      order_index: chapters.length,
    })
    if (error) return setError(error.message)
    setNewChapterTitle('')
    loadChapters()
  }

  async function handleDeleteChapter(id: string, title: string) {
    if (!window.confirm(`Xóa chương "${title}" và toàn bộ bài giảng bên trong?`)) return
    await supabase.from('chapters').delete().eq('id', id)
    loadChapters()
  }

  async function handleAddLesson(chapterId: string, e: FormEvent) {
    e.preventDefault()
    setError(null)
    const title = (newLessonTitle[chapterId] || '').trim()
    const link = (newLessonLink[chapterId] || '').trim()
    const examFileLink = (newExamFileLink[chapterId] || '').trim()
    const solutionFileLink = (newSolutionFileLink[chapterId] || '').trim()
    if (!title || !link) return
    const order = (lessonsByChapter[chapterId]?.length || 0)
    const { error } = await supabase.from('lessons').insert({
      chapter_id: chapterId,
      title,
      link,
      exam_file_link: examFileLink || null,
      solution_file_link: solutionFileLink || null,
      order_index: order,
    })
    if (error) return setError(error.message)
    setNewLessonTitle((p) => ({ ...p, [chapterId]: '' }))
    setNewLessonLink((p) => ({ ...p, [chapterId]: '' }))
    setNewExamFileLink((p) => ({ ...p, [chapterId]: '' }))
    setNewSolutionFileLink((p) => ({ ...p, [chapterId]: '' }))
    loadChapters()
  }

  async function handleDeleteLesson(id: string) {
    await supabase.from('lessons').delete().eq('id', id)
    loadChapters()
  }

  async function handleUploadFile(
    chapterId: string,
    field: 'link' | 'exam' | 'solution',
    file: File,
  ) {
    const fieldKey = `${chapterId}:${field}`
    setUploadingField(fieldKey)
    setError(null)
    try {
      const url = await uploadLessonFile(file, teacher!.id)
      if (field === 'link') setNewLessonLink((p) => ({ ...p, [chapterId]: url }))
      else if (field === 'exam') setNewExamFileLink((p) => ({ ...p, [chapterId]: url }))
      else setNewSolutionFileLink((p) => ({ ...p, [chapterId]: url }))
    } catch (err: any) {
      setError(err.message || 'Có lỗi khi tải file lên.')
    } finally {
      setUploadingField(null)
    }
  }

  return (
    <div className="container">
      <Link to="/teacher/dashboard" className="btn secondary" style={{ marginBottom: 16, display: 'inline-flex' }}>
        ← Trang chủ giáo viên
      </Link>

      <div className="card">
        <h2>📖 Quản lý Chương & Bài giảng</h2>
        <p style={{ fontSize: 13 }}>
          Tổ chức bài giảng theo Chương, gắn link (video, tài liệu, Google Drive...) cho từng bài. Học sinh sẽ
          thấy đúng bài giảng theo khối lớp của mình.
        </p>
        <label>Chọn khối để soạn</label>
        <select value={grade} onChange={(e) => setGrade(e.target.value)} style={{ maxWidth: 200 }}>
          <option value="10">Khối 10</option>
          <option value="11">Khối 11</option>
          <option value="12">Khối 12</option>
        </select>
      </div>

      {blocked.length > 0 && (
        <div className="card" style={{ border: '1px solid var(--danger)' }}>
          <h3 style={{ marginTop: 0 }}>🔒 {blocked.length} link học sinh chưa mở được</h3>
          <p style={{ fontSize: 13 }}>
            Mở từng link → <b>Chia sẻ</b> → Quyền truy cập chung → <b>Bất kỳ ai có đường liên kết</b> (Người xem). Nếu
            các file nằm chung một thư mục Drive, chỉ cần chia sẻ thư mục đó.
          </p>
          <ul style={{ fontSize: 13.5, margin: '0 0 10px' }}>
            {blocked.map((b) => (
              <li key={b.key}>
                {b.lesson} — {b.what}: {b.status === 'missing' ? 'file không còn tồn tại' : 'chưa chia sẻ'}{' '}
                <a href={b.url} target="_blank" rel="noreferrer">
                  Mở link →
                </a>
              </li>
            ))}
          </ul>
          <button type="button" className="btn secondary" disabled={checking} onClick={() => runLinkCheck(allLessons)}>
            {checking ? '⏳ Đang kiểm tra...' : '🔄 Kiểm tra lại'}
          </button>
        </div>
      )}

      <div className="card">
        <h3>+ Thêm chương mới (Khối {grade})</h3>
        <form onSubmit={handleAddChapter} style={{ display: 'flex', gap: 12, alignItems: 'flex-end' }}>
          <div style={{ flex: 1 }}>
            <input
              value={newChapterTitle}
              onChange={(e) => setNewChapterTitle(e.target.value)}
              placeholder='VD: "Chương 1: Mệnh đề - Tập hợp"'
            />
          </div>
          <button className="btn" type="submit" style={{ marginBottom: 12 }}>
            Thêm chương
          </button>
        </form>
        {error && <p style={{ color: 'var(--danger)' }}>{error}</p>}
      </div>

      {chapters.map((c) => (
        <div className="card" key={c.id}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <h3>{c.title}</h3>
            <button className="btn danger" style={{ padding: '4px 12px', fontSize: 12.5 }} onClick={() => handleDeleteChapter(c.id, c.title)}>
              Xóa chương
            </button>
          </div>

          {(lessonsByChapter[c.id] || []).map((l) => (
            <div className="tf-row" key={l.id}>
              <span style={{ flex: 1 }}>{l.title}</span>
              <a href={l.link} target="_blank" rel="noreferrer" style={{ fontSize: 13 }}>
                Bài giảng →
              </a>
              {l.exam_file_link && (
                <a href={l.exam_file_link} target="_blank" rel="noreferrer" style={{ fontSize: 13 }}>
                  📄 Đề
                </a>
              )}
              {l.solution_file_link && (
                <a href={l.solution_file_link} target="_blank" rel="noreferrer" style={{ fontSize: 13 }}>
                  📝 Lời giải
                </a>
              )}
              <button className="btn danger" style={{ padding: '3px 10px', fontSize: 12 }} onClick={() => handleDeleteLesson(l.id)}>
                Xóa
              </button>
            </div>
          ))}

          <form onSubmit={(e) => handleAddLesson(c.id, e)} style={{ marginTop: 12 }}>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 180 }}>
                <label>Tên bài</label>
                <input
                  value={newLessonTitle[c.id] || ''}
                  onChange={(e) => setNewLessonTitle((p) => ({ ...p, [c.id]: e.target.value }))}
                  placeholder='VD: "Bài 1: Mệnh đề"'
                />
              </div>
              <div style={{ flex: 1, minWidth: 180 }}>
                <label>Link bài giảng (bắt buộc) — dán link hoặc tải file trực tiếp</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    style={{ flex: 1, marginBottom: 0 }}
                    value={newLessonLink[c.id] || ''}
                    onChange={(e) => setNewLessonLink((p) => ({ ...p, [c.id]: e.target.value }))}
                    placeholder="https://... hoặc bấm Tải file"
                  />
                  <label className="btn secondary" style={{ cursor: 'pointer', margin: 0, whiteSpace: 'nowrap' }}>
                    {uploadingField === `${c.id}:link` ? '⏳...' : '📤 Tải file'}
                    <input
                      type="file"
                      style={{ display: 'none' }}
                      onChange={(e) => e.target.files?.[0] && handleUploadFile(c.id, 'link', e.target.files[0])}
                    />
                  </label>
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 180 }}>
                <label>Link file đề đính kèm (tùy chọn) — dán link hoặc tải file trực tiếp</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    style={{ flex: 1, marginBottom: 0 }}
                    value={newExamFileLink[c.id] || ''}
                    onChange={(e) => setNewExamFileLink((p) => ({ ...p, [c.id]: e.target.value }))}
                    placeholder="Link hoặc bấm Tải file"
                  />
                  <label className="btn secondary" style={{ cursor: 'pointer', margin: 0, whiteSpace: 'nowrap' }}>
                    {uploadingField === `${c.id}:exam` ? '⏳...' : '📤 Tải file'}
                    <input
                      type="file"
                      style={{ display: 'none' }}
                      onChange={(e) => e.target.files?.[0] && handleUploadFile(c.id, 'exam', e.target.files[0])}
                    />
                  </label>
                </div>
              </div>
              <div style={{ flex: 1, minWidth: 180 }}>
                <label>Link file lời giải tham khảo (tùy chọn) — dán link hoặc tải file trực tiếp</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    style={{ flex: 1, marginBottom: 0 }}
                    value={newSolutionFileLink[c.id] || ''}
                    onChange={(e) => setNewSolutionFileLink((p) => ({ ...p, [c.id]: e.target.value }))}
                    placeholder="Link hoặc bấm Tải file"
                  />
                  <label className="btn secondary" style={{ cursor: 'pointer', margin: 0, whiteSpace: 'nowrap' }}>
                    {uploadingField === `${c.id}:solution` ? '⏳...' : '📤 Tải file'}
                    <input
                      type="file"
                      style={{ display: 'none' }}
                      onChange={(e) => e.target.files?.[0] && handleUploadFile(c.id, 'solution', e.target.files[0])}
                    />
                  </label>
                </div>
              </div>
            </div>
            <button className="btn secondary" type="submit">
              + Thêm bài
            </button>
          </form>
        </div>
      ))}

      {chapters.length === 0 && (
        <div className="card">
          <p style={{ color: 'var(--muted)' }}>Chưa có chương nào cho Khối {grade}.</p>
        </div>
      )}
    </div>
  )
}
