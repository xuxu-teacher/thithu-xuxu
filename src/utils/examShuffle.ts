import { MCQOption, Question } from '../types'

/**
 * ĐẢO THỨ TỰ CÂU HỎI VÀ PHƯƠNG ÁN THEO TỪNG HỌC SINH
 *  - Thứ tự tính từ một "hạt giống" cố định (mã đề + mã học sinh) nên F5, đổi máy vẫn y như cũ.
 *  - Chỉ đổi thứ tự HIỂN THỊ: bài làm vẫn lưu theo mã câu và chữ cái gốc, việc chấm điểm không đổi.
 *  - Câu chỉ đổi chỗ với câu cùng phần (I, II, III); câu tự luận giữ nguyên vì học sinh ghi số câu trên giấy.
 */

/** Bộ sinh số giả ngẫu nhiên có hạt giống (xmur3 + mulberry32): cùng hạt giống -> cùng dãy số. */
function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507)
  h = Math.imul(h ^ (h >>> 13), 3266489909)
  let a = (h ^ (h >>> 16)) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffled<T>(items: T[], seed: string): T[] {
  const rnd = seededRandom(seed)
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

const plain = (html: string) =>
  (html || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().normalize('NFC').toLowerCase()

/** Phương án nhắc tới phương án khác ("Cả A và B", "Tất cả đều đúng") -> đảo sẽ sai nghĩa. */
export function optionsMustStay(options: MCQOption[]): boolean {
  return options.some((o) => {
    const t = plain(o.html)
    return (
      /(tất cả|cả (ba|bốn|hai|3|4|2)|các) (các )?(phương án|đáp án|câu|ý|khẳng định|mệnh đề)?.*(đều|trên)/.test(t) ||
      /^(cả|chỉ|a|b|c) ?.*\b[a-d]\b ?(và|hoặc|,|&) ?\b[a-d]\b/.test(t.replace(/\$[^$]*\$/g, ' '))
    )
  })
}

/** Câu dùng chung dữ kiện ("Dùng cho câu 3 và câu 4", "ở câu trên") -> giữ nguyên thứ tự cả phần đó. */
function linkedToOtherQuestion(q: Question): boolean {
  const t = plain(q.content_html)
  return /(các )?câu (hỏi )?(số )?\d+\s*(và|đến|tới|,|-|–)\s*(câu )?\d+/.test(t) || /câu (trên|trước|kế tiếp|tiếp theo)/.test(t)
}

export function shuffleExam(questions: Question[], seed: string, rules: { questions: boolean; options: boolean }): Question[] {
  let list = questions
  if (rules.questions) {
    list = [...questions]
    for (const part of ['mcq', 'true_false', 'short_answer'] as const) {
      const slots = questions.flatMap((q, i) => (q.part === part ? [i] : []))
      const items = slots.map((i) => questions[i])
      if (items.some(linkedToOtherQuestion)) continue
      shuffled(items, `${seed}:${part}`).forEach((q, k) => {
        list[slots[k]] = q
      })
    }
  }
  if (!rules.options) return list
  return list.map((q) => {
    const opts = q.part === 'mcq' ? ((q.options as MCQOption[]) || []) : []
    return opts.length < 2 || optionsMustStay(opts) ? q : { ...q, options: shuffled(opts, `${seed}:${q.id}`) }
  })
}
