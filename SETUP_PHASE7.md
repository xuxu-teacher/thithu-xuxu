# Cập nhật: Đề 4 phần khối 10, 11 — Phần IV tự luận, AI chấm ảnh bài làm

## Tính năng mới

- **Tạo đề 4 phần**: Phần I trắc nghiệm 4 phương án · Phần II đúng/sai · Phần III trả lời ngắn · Phần IV tự luận.
  Vào lớp → "Tạo đề thi" → "Tạo đề 4 phần". Lớp khối 10, 11 tự chọn sẵn hình thức 4 phần.
  Bảng "Tổng hợp điểm" cảnh báo khi lệch cấu trúc 3 – 2 – 2 – 3 hoặc tổng điểm khác 10.
- **File Word**: thêm tiêu đề `PHẦN IV. Tự luận`, mỗi câu `Câu 1 (1,0 điểm). ...`, ngay dưới ghi `Lời giải` hoặc
  `Hướng dẫn chấm` kèm điểm từng bước. Hệ thống tự đọc điểm trong ngoặc.
- **Học sinh làm bài**: Phần IV làm ra giấy, bấm "📷 Chụp ảnh" hoặc "🖼 Chọn ảnh có sẵn" (tối đa 4 ảnh/câu, ảnh tự
  nén). Hết giờ, Phần I–III tự khóa; học sinh có thêm 10 phút (chỉnh được) để tải ảnh rồi nộp. Hết thời gian cộng
  thêm, hệ thống tự nộp.
- **AI chấm ngay sau khi nộp**: cho điểm từng bước, chỉ lỗi sai + cách sửa, cộng vào tổng điểm (ghi rõ "điểm do AI
  chấm"). Giáo viên vào trang Kết quả → "✍️ Chấm tự luận" để xem ảnh, sửa điểm, cho AI chấm lại.

## Sửa lỗi cũ đi kèm

1. Tải lại trang làm bài không còn được đếm giờ lại từ đầu.
2. Bài làm được lưu tạm liên tục (mở camera trên điện thoại làm trang tải lại vẫn không mất đáp án).
3. Đã nộp bài thì gọi nộp lại không được chấm lại (chặn sửa đáp án sau khi xem lời giải).
4. Trả lời ngắn: `0,5` = `0.5` = `0,50`; đáp án để trống không còn bị tính đúng.
5. Đọc Word: 4 phương án viết trên 1 dòng (cách nhau dấu Tab/khoảng trắng) hoặc 2 dòng (A, B / C, D) giờ tách đúng;
   nhận đúng phương án được gạch chân trên dòng đó.
6. Mở camera/thư viện ảnh để tải bài tự luận không bị tính là "rời tab".

## Cài đặt (làm 1 lần, theo đúng thứ tự)

### Bước 1 — Chạy SQL
Supabase → SQL Editor → dán toàn bộ `supabase/schema_essay.sql` → Run.
(Nếu sau này chạy lại `schema.sql` thì phải chạy lại `schema_essay.sql` ngay sau đó.)

Nếu cô đã từng bật lịch pg_cron "mark-missed-attempts" (README mục 1.4): làm thêm theo hướng dẫn mục 7 ở cuối
file `schema_essay.sql`, nếu không học sinh đang tải ảnh sau giờ đóng cổng có thể bị đánh dấu bỏ thi.

### Bước 2 — Thêm khoá service role lên Vercel
1. Supabase → Project Settings → API → mục **service_role** (secret) → Reveal → Copy.
2. Vercel → project **thithu-xuxu** → Settings → Environment Variables → Add:
   - Name: `SUPABASE_SERVICE_ROLE_KEY`
   - Value: (dán khoá vừa copy) — chọn cả 3 môi trường Production, Preview, Development.
3. Khoá này chỉ dùng ở máy chủ (thư mục `api/`), không lộ ra trình duyệt. Tuyệt đối không dán vào biến có tiền tố `VITE_`.

`GEMINI_API_KEY` đã có sẵn (dùng chung với tính năng Gán ID6) — không cần thêm.

### Bước 3 — Tải code lên GitHub
Giải nén, kéo-thả các thư mục `api`, `src`, `supabase` và file `SETUP_PHASE7.md` vào trang "Upload files" của repo
như mọi lần (ghi đè file cũ). Vercel tự build lại.

## Lưu ý khi dùng

- AI miễn phí (Gemini) giới hạn số lượt/phút: cả lớp nộp cùng lúc thì một số bài có thể báo "chưa chấm được".
  Hệ thống tự chấm lại khi học sinh mở lại trang kết quả; cô cũng có thể bấm "🤖 Chấm … bài đang chờ/lỗi" ở trang
  "Chấm tự luận".
- AI đọc chữ viết tay có thể sai. Bài AI không chắc chắn được gắn nhãn "⚠ nên xem lại". Hướng dẫn chấm càng chi tiết
  (điểm từng bước) thì AI chấm càng sát.
- Ảnh bài làm lưu trong Supabase Storage (bucket riêng tư `essay-images`), xem qua link có hạn 1 giờ.
