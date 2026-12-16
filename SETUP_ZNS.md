# Nhắc học phí tự động qua Zalo OA / ZNS

Bấm **1 nút** ở trang lớp → cả lớp (học sinh "Chưa nộp") nhận tin Zalo. Tin ZNS là tin theo **mẫu đã được Zalo duyệt** nên cần chuẩn bị một lần:

## 1. Zalo OA và ứng dụng
1. Có Zalo Official Account (oa.zalo.me), đã xác thực, có đăng ký dịch vụ ZNS và nạp tiền (mỗi tin ZNS tính phí theo mẫu).
2. Tạo ứng dụng tại developers.zalo.me, liên kết với OA, bật quyền gửi ZNS. Ghi lại **App ID** và **App Secret**.

## 2. Tạo mẫu ZNS (zca.zalo.cloud hoặc trong trang quản lý ZNS) và chờ duyệt
Tên tham số **phải đúng** như sau:

| Tham số | Ý nghĩa | Ví dụ |
|---|---|---|
| `ho_ten` | Họ tên học sinh | Đỗ Thành Khiêm |
| `ma_hs` | Mã học sinh | HS17 |
| `ky_hoc` | Kỳ học phí | tháng 12 |
| `han_nop` | Hạn nộp | 20/12 |
| `so_tien` | Số tiền | 500.000 |
| `ngan_hang` | Ngân hàng | Vietcombank |
| `so_tai_khoan` | Số tài khoản | 0123456789 |
| `chu_tai_khoan` | Chủ tài khoản | NGUYEN THI A |
| `noi_dung_ck` | Nội dung chuyển khoản | HS17 Do Thanh Khiem nop hoc phi |

Nội dung gợi ý: *"Chào {ho_ten} (Mã HS: {ma_hs}). Học phí {ky_hoc} chưa hoàn thành, vui lòng nộp trước {han_nop}, số tiền {so_tien}đ. Ngân hàng {ngan_hang}, STK {so_tai_khoan} – {chu_tai_khoan}. Nội dung CK: {noi_dung_ck}. Nếu đã chuyển khoản, vui lòng phản hồi kèm ảnh biên lai."*

Nội dung thực tế do Zalo duyệt; mẫu có thể bị yêu cầu chỉnh. Lưu lại **Template ID** sau khi duyệt.

## 3. Biến môi trường trên Vercel (Project thithu-xuxu → Settings → Environment Variables)
- `ZALO_APP_ID`, `ZALO_APP_SECRET`
- `ZALO_ZNS_TEMPLATE_ID`
- (thử nghiệm) `ZALO_ZNS_DEV` = `1` → chỉ gửi tới quản trị OA, không tính phí. Xóa biến này khi chạy thật.

Sau khi thêm biến phải **Redeploy**.

## 4. Nạp token ban đầu
1. Chạy `supabase/schema_zns.sql` trong Supabase SQL Editor.
2. Lấy **Access token + Refresh token** của OA (developers.zalo.me → API Explorer → loại "OA Access token").
3. Chạy câu `insert` đã chú thích sẵn trong file SQL (thay 2 token). Từ đó máy chủ tự làm mới và lưu token mới; nếu để quá ~3 tháng không dùng thì refresh token hết hạn, phải lấy lại.

## 5. Sử dụng
Trang lớp → **Gửi nhắc học phí (X)** → tab **⚡ Gửi tự động qua Zalo OA** → điền thông tin ở Phần A → **Gửi cho tất cả**.

Lưu ý: học sinh phải có Zalo dùng đúng số điện thoại đã nhập; ZNS không gửi được cho số không có Zalo (hiện lỗi từng dòng, có nút Gửi lại).
