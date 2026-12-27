# Bước 10 — Tối ưu khi nhiều học sinh thi cùng lúc

Làm ĐÚNG THỨ TỰ, vào lúc không có lớp nào đang thi:

1. **Supabase → SQL Editor**: chạy `supabase/schema_exam_files.sql` trước (BẮT BUỘC), rồi dán toàn bộ `supabase/schema_performance.sql` → Run. Cuối cùng chạy `supabase/kiem_tra_he_thong.sql`, mọi dòng phải là OK. Chạy lại nhiều lần vẫn an toàn, không xóa dữ liệu. Web cũ vẫn chạy bình thường sau bước này.
2. **GitHub → repo thithu-xuxu → Add file → Upload files**: kéo thả các thư mục `api`, `src`, `supabase` và file `SETUP_PHASE10.md` → Commit. Vercel tự build. Không cần thêm biến môi trường.
3. **Thử lại**: đăng nhập 1 tài khoản học sinh, vào thi, chọn vài đáp án, F5 (đáp án phải còn), nộp bài.

Kiểm tra bộ nhớ đệm: mở đề 2 lần bằng 2 tài khoản, nhấn F12 → Network → `exam-content` → Response Headers, lần sau phải có `x-vercel-cache: HIT`.

**Lưu ý:** nếu sau này chạy lại `schema.sql`, `schema_essay.sql`, `schema_fix_scoring_pdf.sql` hoặc `schema_exam_files.sql` thì phải chạy lại `schema_performance.sql` ngay sau đó.

**Quay lại bản cũ:** Vercel → Deployments → bản trước → Promote to Production. Không cần gỡ SQL.
