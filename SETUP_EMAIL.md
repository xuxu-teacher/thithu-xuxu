# Nhắc học phí qua Gmail (miễn phí, 1 nút)

1. **Supabase**: chạy `supabase/schema_student_email.sql` trong SQL Editor (thêm cột email + 2 hàm). Chưa chạy thì web vẫn hoạt động bình thường, chỉ chưa bắt học sinh nhập Gmail.
2. **Mật khẩu ứng dụng Gmail**: tài khoản Gmail dùng để gửi → bật *Xác minh 2 bước* → myaccount.google.com/apppasswords → tạo mật khẩu ứng dụng (16 ký tự).
3. **Vercel** (thithu-xuxu → Settings → Environment Variables): `GMAIL_USER` (địa chỉ Gmail gửi), `GMAIL_APP_PASSWORD` (16 ký tự), tuỳ chọn `GMAIL_FROM_NAME`. Sau đó **Redeploy**.
4. Học sinh đăng nhập lần đầu sẽ phải nhập Gmail của mình. Trang lớp → **Gửi nhắc học phí** → tab **✉️ Gửi qua Gmail** → **Gửi cho tất cả**.

Giới hạn: Gmail cá nhân gửi tối đa khoảng 500 email/ngày. Email có thể vào mục Spam lần đầu — nhắc học sinh kiểm tra.
