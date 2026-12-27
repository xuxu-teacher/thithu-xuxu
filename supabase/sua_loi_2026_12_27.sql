-- ============================================================
-- SỬA LỖI "function get_exam_files(uuid, uuid) does not exist" (27/12/2026)
-- ============================================================
-- Cách chạy: Supabase -> SQL Editor -> New query -> dán TOÀN BỘ file này -> Run.
-- Chạy lại nhiều lần vẫn an toàn. KHÔNG xóa/sửa bài làm, điểm, câu hỏi, học sinh.
-- Nếu có lỗi giữa chừng thì toàn bộ được hoàn tác, không để lại trạng thái dở dang.
--
--  PHẦN 1: nội dung schema_exam_files.sql   (hàm get_exam_files, cột file lời giải, cho phép file Word)
--  PHẦN 2: nội dung schema_student_email.sql (cột email + 2 hàm nhập Gmail)
--  PHẦN 2b: đáp án, lời giải chỉ mở sau giờ đóng cổng
--  PHẦN 3: khóa 2 hàm kho câu hỏi và kho file bài giảng cho đúng chủ sở hữu
--  PHẦN 4: tự kiểm tra — bảng kết quả hiện ở cuối, mọi dòng phải là "OK"
-- ============================================================
begin;

-- ==================== PHẦN 1 ====================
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

-- ==================== PHẦN 2 ====================
-- ============================================================
-- GMAIL HỌC SINH — để giáo viên gửi nhắc học phí hàng loạt qua email
-- ============================================================
-- Chạy trong Supabase SQL Editor. An toàn chạy lại nhiều lần.
-- Học sinh không dùng Supabase Auth nên đọc/ghi email qua RPC (giống get_my_tuition_status).
-- ============================================================

alter table students add column if not exists email text;

create or replace function get_my_email(p_student_id uuid)
returns text
language sql security definer as $$
  select email from students where id = p_student_id;
$$;

-- Chỉ nhận địa chỉ @gmail.com hợp lệ.
create or replace function set_my_email(p_student_id uuid, p_email text)
returns boolean
language plpgsql security definer as $$
declare
  v text := lower(trim(p_email));
begin
  if v !~ '^[a-z0-9._+-]+@gmail\.com$' then
    raise exception 'Vui lòng nhập địa chỉ Gmail hợp lệ (dạng ten@gmail.com).';
  end if;
  update students set email = v where id = p_student_id;
  return found;
end;
$$;

grant execute on function get_my_email(uuid) to anon, authenticated;
grant execute on function set_my_email(uuid, text) to anon, authenticated;

-- ==================== PHẦN 2b ====================
-- Đáp án + lời giải chỉ mở sau giờ đóng cổng (trích từ schema_performance.sql bản mới)
create or replace function get_exam_result(p_exam_id uuid, p_student_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v jsonb;
begin
  select jsonb_build_object(
           'title', e.title, 'scoring_method', e.scoring_method, 'content_version', e.content_version,
           'solutions_open', exam_solutions_open(e.id), 'solutions_open_at', exam_solutions_open_at(e.id),
           'attempt', (select jsonb_build_object('status', a.status, 'answers', a.answers, 'score', a.score,
                              'objective_score', a.objective_score, 'essay_score', a.essay_score)
                         from attempts a where a.exam_id = e.id and a.student_id = p_student_id),
           'files', (select to_jsonb(f) from get_exam_files(e.id, p_student_id) f))
    into v
    from exams e where e.id = p_exam_id;
  return v;
end;
$$;

create or replace function get_exam_solutions(p_exam_id uuid, p_student_id uuid)
returns table (id uuid, correct_answer text, explanation_html text, tf_correct jsonb)
language sql stable security definer set search_path = public as $$
  select q.id, q.correct_answer, q.explanation_html,
         case when q.part = 'true_false' and jsonb_typeof(q.options) = 'array' then (
           select jsonb_object_agg(o->>'key', o->'correct') from jsonb_array_elements(q.options) o
         ) end
    from questions q
   where q.exam_id = p_exam_id and exam_solutions_open(p_exam_id)
     and exists (select 1 from attempts a
                  where a.exam_id = p_exam_id and a.student_id = p_student_id and a.status = 'submitted');
$$;

create or replace function get_exam_questions(p_exam_id uuid, p_student_id uuid)
returns table (
  id uuid, order_index int, part text, content_html text, image_url text,
  options jsonb, correct_answer text, explanation_html text, points numeric
) language plpgsql security definer set search_path = public as $$
declare
  v_submitted boolean;
begin
  if not exists (
    select 1 from exams e join students s on s.class_id = e.class_id
     where e.id = p_exam_id and s.id = p_student_id and now() >= e.open_at
  ) then
    return;
  end if;

  select exists(
    select 1 from attempts a
    where a.exam_id = p_exam_id and a.student_id = p_student_id and a.status = 'submitted'
  ) and exam_solutions_open(p_exam_id) into v_submitted; -- chưa đóng cổng: trả đề KHÔNG đáp án

  if v_submitted then
    return query
      select q.id, q.order_index, q.part, q.content_html, q.image_url,
             q.options, q.correct_answer, q.explanation_html, q.points
      from questions q where q.exam_id = p_exam_id order by q.order_index;
  else
    return query
      select q.id, q.order_index, q.part, q.content_html, q.image_url,
             case when q.part = 'true_false' then (
               select jsonb_agg(jsonb_build_object('key', o->>'key', 'html', o->>'html'))
               from jsonb_array_elements(q.options) o
             ) else q.options end,
             null::text, null::text, q.points
      from questions q where q.exam_id = p_exam_id order by q.order_index;
  end if;
end;
$$;

-- ==================== PHẦN 3 ====================
-- Hai hàm này đang chạy bằng quyền cao nhất và ai có khóa công khai của web cũng gọi được.
-- "security invoker" -> tuân theo RLS: giáo viên chỉ đọc kho câu hỏi và ghi vào đề CỦA MÌNH.
alter function create_exam_from_matrix(uuid, uuid, text, jsonb) security invoker;
alter function question_bank_counts(uuid, text) security invoker;
revoke execute on function create_exam_from_matrix(uuid, uuid, text, jsonb) from public, anon;
revoke execute on function question_bank_counts(uuid, text) from public, anon;
grant execute on function create_exam_from_matrix(uuid, uuid, text, jsonb) to authenticated;
grant execute on function question_bank_counts(uuid, text) to authenticated;

-- Kho file bài giảng: trước đây tài khoản đăng nhập nào cũng xóa được file của người khác.
-- Web lưu file theo đường dẫn <mã giáo viên>/<tên file> nên giới hạn theo thư mục đầu.
drop policy if exists "lesson_files_teacher_upload" on storage.objects;
create policy "lesson_files_teacher_upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'lesson-files' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "lesson_files_teacher_delete" on storage.objects;
create policy "lesson_files_teacher_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'lesson-files' and (storage.foldername(name))[1] = auth.uid()::text);

commit;

-- Báo máy chủ API nạp lại danh sách hàm ngay
notify pgrst, 'reload schema';

-- ==================== PHẦN 4 ====================
with can_co(loai, ten, file_sql) as (values
  ('hàm','student_login','schema.sql'), ('hàm','get_exam_info','schema.sql'),
  ('hàm','list_exams_for_student','schema.sql'), ('hàm','get_student_progress','schema.sql'),
  ('hàm','get_student_lessons','schema.sql'), ('hàm','report_tab_switch','schema.sql'),
  ('hàm','hash_password','schema.sql'),
  ('hàm','start_attempt','schema_essay.sql'), ('hàm','get_my_attempt','schema_essay.sql'),
  ('hàm','attempt_main_deadline','schema_essay.sql'), ('hàm','recalc_attempt_total','schema_essay.sql'),
  ('hàm','essay_append_image','schema_essay.sql'), ('hàm','essay_remove_image','schema_essay.sql'),
  ('hàm','sa_equal','schema_fix_scoring_pdf.sql'), ('hàm','mcq_norm','schema_fix_scoring_pdf.sql'),
  ('hàm','tf_bool','schema_fix_scoring_pdf.sql'), ('hàm','regrade_exam','schema_fix_scoring_pdf.sql'),
  ('hàm','student_has_submitted','schema_exam_files.sql'), ('hàm','get_exam_files','schema_exam_files.sql'),
  ('hàm','list_submitted_exam_files','schema_exam_files.sql'), ('hàm','exam_solutions_open','schema_exam_files.sql'),
  ('cột','exams.source_pdf_url','schema_fix_scoring_pdf.sql'),
  ('cột','exams.solution_pdf_url','schema_exam_files.sql'), ('cột','exams.solution_pdf_path','schema_exam_files.sql'),
  ('cột','exams.solution_pdf_generated','schema_exam_files.sql'),
  ('hàm','get_my_email','schema_student_email.sql'), ('hàm','set_my_email','schema_student_email.sql'),
  ('cột','students.email','schema_student_email.sql'),
  ('hàm','get_my_tuition_status','schema_tuition.sql'), ('cột','students.tuition_paid','schema_tuition.sql'),
  ('hàm','get_class_public_info','schema_tuition_applications.sql'),
  ('hàm','submit_tuition_application','schema_teacher_disclosure.sql'),
  ('hàm','get_teacher_disclosure_for_class','schema_teacher_disclosure.sql'),
  ('hàm','get_teacher_schedule_for_class','schema_teacher_disclosure.sql'),
  ('hàm','list_practice_exams','schema_practice_exams.sql'),
  ('hàm','get_practice_exam_questions','schema_practice_exams.sql'),
  ('hàm','question_bank_counts','schema_question_bank.sql'),
  ('hàm','create_exam_from_matrix','schema_question_bank.sql'),
  ('cột','paper_sheets.so_phach','schema_paper_grading.sql'),
  ('hàm','enter_exam','schema_performance.sql'), ('hàm','get_exam_content','schema_performance.sql'),
  ('hàm','get_exam_result','schema_performance.sql'), ('hàm','get_exam_solutions','schema_performance.sql'),
  ('hàm','student_home','schema_performance.sql'), ('hàm','submit_attempt','schema_performance.sql'),
  ('hàm','save_attempt_progress','schema_performance.sql'), ('hàm','lock_objective_answers','schema_performance.sql'),
  ('cột','exams.content_version','schema_performance.sql')
), kq as (
  select c.*, case c.loai
    when 'hàm' then exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                             where n.nspname = 'public' and p.proname = c.ten)
    else exists (select 1 from information_schema.columns k where k.table_schema = 'public'
                   and k.table_name = split_part(c.ten, '.', 1) and k.column_name = split_part(c.ten, '.', 2))
  end as co from can_co c
)
select case when co then 'OK' else 'THIẾU' end as ket_qua, loai, ten,
       case when co then '' else 'Chạy supabase/' || file_sql end as cach_xu_ly
  from kq
union all
-- Đề rỗng (lưu dở vì mất mạng): học sinh không nộp được -> bị khóa luôn đợt thi kế tiếp.
select 'ĐỀ RỖNG', 'đề thi', e.title || ' (đợt ' || e.wave_number || ', lớp ' || coalesce(c.class_code, '?') || ')',
       'Mở đề trên web: thêm câu hỏi hoặc xóa đề'
  from public.exams e left join public.classes c on c.id = e.class_id
 where not exists (select 1 from public.questions q where q.exam_id = e.id)
order by 1 desc, 4, 3;
