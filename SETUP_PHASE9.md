# Cập nhật: Chấm phiếu TÔ Ô (phiếu trường có phách + phiếu lớp do web tạo)

## Thay đổi chính

- **Phần I (A/B/C/D) và Phần II (Đúng/Sai) đọc bằng xử lý ảnh**, không dùng AI: máy dò các ô vuông đen ■,
  nắn thẳng ảnh, dò lại tâm từng ô rồi đo độ đậm. Ảnh chụp nghiêng, xoay ngược, bóng đổ, giấy hơi cong vẫn đọc đúng.
  Tô 2 ô, ô tô mờ, vết tẩy chưa sạch → **tô vàng để cô quyết**, phiếu còn ô vàng thì chưa cho lưu.
- **Chữ viết tay** (mã đề, mã phách + số phách / họ tên – STT – lớp, đáp số Phần III): web cắt riêng vùng chữ,
  nắn thẳng rồi gửi AI đọc 2 lần bằng 2 model để đối chiếu. AI hết lượt → Phần I, II vẫn chấm xong, cô nhập tay phần còn lại.
- Mỗi phiếu có **ảnh đối chiếu**: phiếu đã nắn thẳng, vòng xanh = ô máy đọc, vòng cam = hàng cần rà.
- **2 loại phiếu** (chọn khi tạo đợt chấm):
  1. *Phiếu tô ô do web tạo* — bài kiểm tra tại lớp, đúng số câu của đề, có Họ tên – STT – Lớp – Mã đề.
     Nút **🖨 In / tải PDF mẫu phiếu** trong trang đợt chấm. Đề ngắn (vừa nửa trang) tự in 2 phiếu/tờ A4 để cắt đôi.
     Phiếu có dãy ô mã cấu trúc ở mép trên: dùng nhầm phiếu của đề khác số câu, máy báo lỗi ngay.
  2. *Phiếu của trường (đã cắt phách)* — phiếu in sẵn 40 – 6 – 8 câu; chỉ cần chụp ảnh, không cần đúng kích cỡ.
     Nhận diện bài bằng **Mã phách + Số phách** ("01" và "1" coi là một).
- **Đáp án**: tô lên một tờ phiếu rồi chụp/scan, **hoặc** chọn file PDF / ảnh có **bảng đáp án** của đề
  (một hoặc nhiều mã đề; PDF dài thì ghi số trang có bảng đáp án), hoặc nhập trực tiếp trên lưới.
- **Phần III**: học sinh ghi phân số (VD 13/4) mà bằng giá trị đáp án (3,25) → tính đúng, ô vẫn tô vàng để cô biết.
- **Ghép phách** (tab Kết quả): "⬇ File ghép phách" tải Excel đã điền sẵn các phách đã chấm → cô điền Họ và tên, Lớp →
  "🔗 Ghép phách từ Excel". Xuất Excel có thêm cột Mã phách, Số phách.
- Các đợt chấm cũ (phiếu viết tay) vẫn mở, xem, xuất Excel và chấm như trước.

## Cài đặt

### Bước 1 — Chạy SQL (bắt buộc)
Supabase → SQL Editor → dán toàn bộ `supabase/schema_paper_grading.sql` → Run (chạy lại nhiều lần vẫn an toàn;
lần này chỉ thêm 3 cột `ma_phach`, `so_phach`, `stt`).

### Bước 2 — Tải code lên GitHub (giữ nguyên đường dẫn thư mục)

| File | |
|---|---|
| `src/utils/bubbleOmr.ts` | mới — thuật toán đọc ô tô |
| `src/utils/sheetTemplates.ts` | mới — mẫu phiếu trường + phiếu lớp |
| `src/utils/printSheets.ts` | mới — in / lưu PDF mẫu phiếu |
| `src/utils/omr.ts` | sửa |
| `src/pages/TeacherPaperGrading.tsx` | sửa |
| `src/pages/TeacherPaperGradingDetail.tsx` | sửa |
| `api/omr.ts` | sửa (thêm chế độ đọc chữ viết tay, đọc bảng đáp án) |
| `supabase/schema_paper_grading.sql` | sửa |

Không cần thêm thư viện hay biến môi trường mới.

## Lưu ý khi chụp / in

- Chụp cả tờ phiếu, **thấy đủ 4 ô vuông đen ở góc** (phiếu trường: 6 ô vuông quanh Phần I), đặt phẳng, đủ sáng.
- Phiếu lớp khổ nửa trang: **cắt đôi trước khi chụp** (mỗi ảnh một phiếu).
- In phiếu lớp: khổ A4, tỉ lệ 100%, không co giãn; giữ nguyên các ô vuông đen và dãy ô mã ở mép trên.
- Bút bi xanh/đen hay bút chì đều được; tô kín lòng ô.
