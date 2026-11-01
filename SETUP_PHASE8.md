# Cập nhật: Chấm phiếu trả lời giấy bằng ảnh chụp / scan / camera

## Tính năng mới

- Menu **Công cụ → 📷 Chấm phiếu giấy**. Mỗi "đợt chấm" = một đề giấy cho một lớp, khai báo số câu và điểm
  từng phần (mặc định 12 – 4 – 6; 0,25 – 1 – 0,5; Phần 2 tính theo thang Bộ GDĐT).
- **Tab 1 – Đáp án**: ghi đáp án lên một tờ phiếu (ô Mã đề ghi mã, ô Họ tên ghi "ĐÁP ÁN"), chụp hoặc chọn ảnh.
  Máy đọc 2 lần bằng 2 model để đối chiếu, ô nào chưa chắc thì tô vàng. Đáp án phải đủ mọi ô và Phần 3 phải là số
  mới lưu được. Mỗi mã đề một bảng đáp án. Sửa đáp án sau khi đã chấm thì các phiếu của mã đề đó được chấm lại.
- **Tab 2 – Chấm phiếu**: "📸 Bật camera chụp liên tục" (chụp lần lượt từng tờ), hoặc "🖼 Chọn ảnh / file scan"
  (chọn nhiều ảnh cùng lúc; file PDF từ máy scan thì mỗi trang là một phiếu). Máy đọc lần lượt từng phiếu:
  - Họ tên → tự khớp với danh sách lớp (không dấu, sai chính tả nhẹ vẫn khớp). Không chắc thì tô vàng để chọn lại.
  - Mã đề → tự lấy đúng bảng đáp án.
  - Phần 2 nhận cả **Đ / S** và **Đúng / Sai** (có dấu, không dấu, hoa, thường).
  - Ô chữ mờ, gạch xoá, viết lệch ô, hai lần đọc khác nhau → tô vàng, kèm lý do. Rê chuột vào ô sai để xem đáp án.
  - Phiếu không còn ô vàng, đã có học sinh và mã đề → bấm "💾 Lưu tất cả phiếu đã sẵn sàng".
- **Tab 3 – Kết quả**: bảng điểm (P1, P2, P3, tổng), danh sách học sinh chưa có phiếu, xem/sửa từng phiếu,
  **Xuất Excel** gồm 3 trang: Kết quả (kèm đáp án từng ô của học sinh), Đáp án, Tỉ lệ đúng từng câu.
- Mẫu phiếu Word có ô Họ tên, Lớp, Mã đề: `public/templates/mau-phieu-tra-loi.docx` (có link tải ngay trên trang).

## Cài đặt (làm 1 lần)

### Bước 1 — Chạy SQL
Supabase → SQL Editor → dán toàn bộ `supabase/schema_paper_grading.sql` → Run.

### Bước 2 — Tải code lên GitHub
Tải các file mới/đã sửa lên repo, giữ nguyên đường dẫn thư mục:

| File | |
|---|---|
| `api/omr.ts` | mới |
| `src/utils/omr.ts` | mới |
| `src/components/PaperAnswerGrid.tsx` | mới |
| `src/components/CameraCapture.tsx` | mới |
| `src/pages/TeacherPaperGrading.tsx` | mới |
| `src/pages/TeacherPaperGradingDetail.tsx` | mới |
| `src/App.tsx` | sửa (thêm 2 đường dẫn trang) |
| `src/components/TopBar.tsx` | sửa (thêm mục menu) |
| `supabase/schema_paper_grading.sql` | mới |
| `public/templates/mau-phieu-tra-loi.docx` | mới |

### Bước 3 — Biến môi trường Vercel
Dùng lại `GEMINI_API_KEY` sẵn có, không cần thêm gì. Tuỳ chọn: `OMR_MODELS` = danh sách model riêng cho việc đọc
phiếu (cách nhau dấu phẩy, model đọc chữ tốt nhất để đầu). Chế độ "đọc 2 lần" dùng model thứ nhất và thứ hai trong
danh sách — nếu danh sách chỉ có 1 model thì không đối chiếu được.

## Lưu ý khi chụp

- Đặt phiếu phẳng trên nền tối màu, đủ sáng, không bóng đổ; cả 3 bảng nằm trọn trong khung.
- Camera cần web chạy HTTPS (thithu-xuxu.vercel.app đã có) và cho phép quyền Camera trong trình duyệt.
- Ảnh HEIC của iPhone mở trên máy tính Windows có thể lỗi — chụp bằng nút Camera của web, hoặc đổi sang JPG.
- Mỗi phiếu tốn 1 lượt AI (2 lượt nếu bật đọc 2 lần). Gemini miễn phí giới hạn số lượt/phút nên máy đọc lần lượt
  từng phiếu.
- Ảnh phiếu không lưu lên máy chủ, chỉ lưu đáp án đã đọc và điểm. Muốn đối chiếu sau này thì giữ ảnh gốc.
