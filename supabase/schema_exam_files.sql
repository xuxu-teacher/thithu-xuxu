-- ============================================================
-- FILE ĐÍNH KÈM CỦA ĐỀ: FILE ĐỀ THI + FILE LỜI GIẢI CHI TIẾT (PDF hoặc Word)
-- ============================================================
-- Chạy SAU schema_fix_scoring_pdf.sql, trong Supabase SQL Editor. Chạy lại nhiều lần vẫn an toàn.
-- (Nếu CHƯA chạy schema_fix_scoring_pdf.sql thì file này vẫn tự tạo đủ cột/bucket cần thiết.)
--
-- Học sinh CHƯA nộp bài: các hàm dưới đây trả URL = null (không lộ link).
-- Học sinh ĐÃ nộp bài: trả link file đề; link file lời giải chỉ trả SAU GIỜ ĐÓNG CỔNG.
-- ============================================================

-- 1) Cột trên bảng exams
alter table exams add column if not exists source_pdf_url text;
alter table exams add column if not exists source_pdf_path text;
alter table exams add column if not exists source_pdf_generated boolean not null default false;
alter table exams add column if not exists solution_pdf_url text;      -- link file lời giải chi tiết
alter table exams add column if not exists solution_pdf_path text;     -- đường dẫn trong bucket
alter table exams add column if not exists solution_pdf_generated boolean not null default false;

-- 2) Bucket 'exam-files' — PHẢI là public để học sinh (không đăng nhập Supabase) tải được qua link.
--    Nếu trước đây bucket được tạo tay ở chế độ Private -> link trả lỗi 400/403/404: lệnh dưới sửa lại.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('exam-files', 'exam-files', true, 52428800, array[
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword'
])
on conflict (id) do update
  set public = true,
      file_size_limit = 52428800,
      allowed_mime_types = array[
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/msword'
      ];

-- 3) Quyền Storage
--  * ĐỌC FILE: bucket public -> ai có đúng link thì tải được (đường dẫn chứa mã ngẫu nhiên, không đoán được).
--    KHÔNG tạo policy SELECT cho anon: policy đó cho phép LIỆT KÊ toàn bộ file -> học sinh chưa thi
--    cũng dò ra link đề/lời giải. Link chỉ được cấp qua RPC bên dưới sau khi nộp bài.
--  * GHI/XOÁ: giáo viên chỉ trong thư mục của mình: exam-files/<teacher_id>/<exam_id>/...
drop policy if exists "exam_files_public_read" on storage.objects;  -- gỡ policy mở rộng nếu lỡ tạo trước đó
drop policy if exists "exam_files_teacher_insert" on storage.objects;
create policy "exam_files_teacher_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'exam-files' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "exam_files_teacher_update" on storage.objects;
create policy "exam_files_teacher_update" on storage.objects for update to authenticated
  using (bucket_id = 'exam-files' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "exam_files_teacher_delete" on storage.objects;
create policy "exam_files_teacher_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'exam-files' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "exam_files_teacher_select" on storage.objects;
create policy "exam_files_teacher_select" on storage.objects for select to authenticated
  using (bucket_id = 'exam-files' and (storage.foldername(name))[1] = auth.uid()::text);

-- 4) "Học sinh đã thi": có bài ở trạng thái đã nộp (status = 'submitted') HOẶC đã có thời điểm nộp / điểm.
create or replace function student_has_submitted(p_exam_id uuid, p_student_id uuid)
returns boolean language sql stable security definer as $$
  select exists (
    select 1 from attempts a
     where a.exam_id = p_exam_id and a.student_id = p_student_id
       and (a.status = 'submitted' or a.submitted_at is not null)
  );
$$;

-- 4b) LỜI GIẢI CHỈ MỞ SAU GIỜ ĐÓNG CỔNG (tránh em nộp sớm gửi đáp án cho bạn chưa thi).
--     Đề có tự luận: cộng thêm thời gian tải ảnh, vì lúc đó vẫn còn học sinh đang làm Phần IV.
--     Cô dời giờ đóng cổng (cho thi bù) thì lời giải tự khóa lại tới giờ mới.
create or replace function exam_solutions_open_at(p_exam_id uuid)
returns timestamptz language sql stable security definer set search_path = public as $$
  select e.close_at + case when exists (select 1 from questions q where q.exam_id = e.id and q.part = 'essay')
                           then make_interval(mins => e.essay_grace_minutes) else interval '0' end
    from exams e where e.id = p_exam_id;
$$;
create or replace function exam_solutions_open(p_exam_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(now() >= exam_solutions_open_at(p_exam_id), false);
$$;
grant execute on function exam_solutions_open_at(uuid) to anon, authenticated;
grant execute on function exam_solutions_open(uuid) to anon, authenticated;

-- 5) File của 1 đề cho trang Kết quả. Luôn trả về 1 dòng để giao diện biết trạng thái:
--    has_submitted = false -> 2 URL luôn null.
drop function if exists get_exam_files(uuid, uuid);
create or replace function get_exam_files(p_exam_id uuid, p_student_id uuid)
returns table (has_submitted boolean, source_url text, solution_url text)
language sql stable security definer as $$
  select s.ok,
         case when s.ok then nullif(e.source_pdf_url, '') end,
         case when s.ok and exam_solutions_open(e.id) then nullif(e.solution_pdf_url, '') end
    from exams e
    cross join lateral (select student_has_submitted(e.id, p_student_id) as ok) s
   where e.id = p_exam_id;
$$;

-- 6) File của MỌI đề học sinh đã nộp (cho trang chủ). Có cả đề cũ chưa đính kèm file (URL = null)
--    để giao diện hiện nút mờ + chú thích, không bị "mất nút".
drop function if exists list_submitted_exam_files(uuid);
create or replace function list_submitted_exam_files(p_student_id uuid)
returns table (exam_id uuid, source_url text, solution_url text)
language sql stable security definer as $$
  select e.id, nullif(e.source_pdf_url, ''),
         case when exam_solutions_open(e.id) then nullif(e.solution_pdf_url, '') end
    from exams e
   where exists (
     select 1 from attempts a
      where a.exam_id = e.id and a.student_id = p_student_id
        and (a.status = 'submitted' or a.submitted_at is not null)
   );
$$;

-- Giữ tương thích bản cập nhật trước (nếu trình duyệt học sinh còn bản web cũ trong bộ nhớ đệm)
create or replace function get_exam_pdf_url(p_exam_id uuid, p_student_id uuid)
returns text language sql stable security definer as $$
  select case when student_has_submitted(p_exam_id, p_student_id) then e.source_pdf_url end
    from exams e where e.id = p_exam_id;
$$;

grant execute on function student_has_submitted(uuid, uuid) to anon, authenticated;
grant execute on function get_exam_files(uuid, uuid) to anon, authenticated;
grant execute on function list_submitted_exam_files(uuid) to anon, authenticated;
grant execute on function get_exam_pdf_url(uuid, uuid) to anon, authenticated;

-- Báo PostgREST nạp lại danh sách hàm ngay (tránh lỗi "Could not find the function ... in the schema cache")
notify pgrst, 'reload schema';
