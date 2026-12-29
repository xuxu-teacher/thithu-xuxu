# Nâng cấp thi thử (29/12/2026)

## Việc cần làm một lần
1. Supabase → SQL Editor → New query → dán toàn bộ `supabase/nang_cap_2026_12_29.sql` → Run. Bảng kết quả phải toàn chữ **OK**.
2. Supabase → Edge Functions: xóa `generate-similar-questions` (web không dùng nữa, đã thay bằng `/api/similar`).
   Triển khai lại `classify-questions` và `detect-correct-answers` từ thư mục `supabase/functions` (bản mới chỉ cho giáo viên gọi).

Chưa chạy bước 1 thì web vẫn thi được như cũ, chỉ chưa có các lựa chọn mới.
Sau này chạy lại một file SQL cũ thì phải chạy lại file `nang_cap_2026_12_29.sql` ngay sau đó.

## Bảng dữ liệu
| Bảng | Cột mới |
|---|---|
| `exams` | `answer_reveal_mode` (`AFTER_EXAM_DEADLINE` mặc định, `IMMEDIATE_AFTER_SUBMIT`), `shuffle_questions`, `shuffle_options`, `require_fullscreen`, `max_violations` (0 = chỉ ghi nhận) |
| `attempts` | `submit_key` (khóa chống trùng của lần nộp được ghi nhận) |
| `similar_variants` | bảng mới: câu tương tự đã sinh, tối đa 12 câu cho mỗi câu gốc |

File chỉ đề dùng cột có sẵn `source_pdf_url`.

## Bộ nhớ đệm
- Đề không đáp án: `/api/exam-content?id=...&v=<content_version>`, CDN Vercel giữ 7 ngày; sửa đề thì `content_version` tăng, địa chỉ đổi.
- File chỉ đề và file lời giải: đường dẫn đổi mỗi lần thay file, `Cache-Control` 1 năm.
- Bài làm: `localStorage`, khóa `exam_draft:<đề>:<học sinh>`, đồng bộ mỗi 20–25 giây.
