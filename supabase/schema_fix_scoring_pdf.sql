-- ============================================================
-- SỬA LỖI CHẤM ĐIỂM + TẢI ĐỀ THI PDF SAU KHI THI
-- ============================================================
-- Chạy SAU schema.sql và schema_essay.sql, trong Supabase SQL Editor.
-- An toàn khi chạy lại nhiều lần.
--
-- Nội dung:
--  A) Hàm chuẩn hoá & so khớp dùng chung — soi gương 1-1 với src/utils/scoring.ts:
--     sa_normalize, sa_value, sa_equal (Phần III) · mcq_norm (Phần I) · tf_bool (Phần II).
--  B) score_objective: MỘT hàm chấm Phần I–III duy nhất ở máy chủ, dùng cho cả
--     submit_attempt (nộp bài) và regrade_exam (chấm lại khi GV sửa đáp án).
--  C) regrade_exam: GV sửa đáp án sau khi HS đã nộp -> chấm lại toàn bộ bài đã nộp.
--  D) PDF đề thi: cột exams.source_pdf_url / source_pdf_path / source_pdf_generated,
--     bucket 'exam-files', RPC chỉ trả link PDF cho HS ĐÃ nộp bài.
-- ============================================================

-- ============================================================
-- A) CHUẨN HOÁ & SO KHỚP
-- ============================================================

-- Phần III: chuẩn hoá đáp án (GV) và bài làm (HS) trước khi so:
--  bỏ vỏ HTML/LaTeX ($, {}, \dfrac{a}{b} -> a/b, \, ...), bỏ mọi khoảng trắng,
--  dấu phẩy -> dấu chấm, dấu trừ Unicode (− – — ‐ ‑ ﹣ －) -> '-',
--  số thực -> dạng số chuẩn (2,50 = 2.5 ; ,5 = 0.5 ; -0 = 0 ; +3 = 3), còn lại viết thường.
create or replace function sa_normalize(p text)
returns text language plpgsql immutable as $$
declare
  s text := coalesce(p, '');
  num_re constant text := '^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)$';
  n numeric;
begin
  s := regexp_replace(s, '<[^>]*>', '', 'g');
  s := regexp_replace(s, '&nbsp;', ' ', 'gi');
  s := regexp_replace(s, '\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}', '\1/\2', 'g');
  s := regexp_replace(s, '\\(text|mathrm|textbf|mathbf)\s*\{([^{}]*)\}', '\2', 'g');
  s := regexp_replace(s, '\\left|\\right|\\[,;:! ]', '', 'g');
  s := regexp_replace(s, '\\\(|\\\)|\\\[|\\\]', '', 'g');
  s := regexp_replace(s, '[${}]', '', 'g');
  s := translate(s, U&'\2212\2012\2013\2014\2010\2011\FE63\FF0D\FF0B', '--------+');
  s := regexp_replace(s, U&'[[:space:]\00A0\2000-\200B\202F\205F\3000\FEFF]+', '', 'g');
  s := replace(s, ',', '.');
  if s !~ num_re and s ~ '\.$' and left(s, -1) ~ num_re then
    s := left(s, -1);
  end if;
  if s <> '' and s ~ num_re then
    n := s::numeric;
    return trim_scale(n)::text;   -- 2.50 -> 2.5 ; -0 -> 0 ; .5 -> 0.5
  end if;
  return lower(s);
end;
$$;

-- Giá trị số của đáp án (nhận cả phân số a/b); không phải số -> null
create or replace function sa_value(p text)
returns numeric language plpgsql immutable as $$
declare
  s text := sa_normalize(p);
  num_re constant text := '^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)$';
  m text[];
begin
  if s = '' then return null; end if;
  if s ~ num_re then return s::numeric; end if;
  m := regexp_match(s, '^([+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+))/([+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+))$');
  if m is not null and m[2]::numeric <> 0 then
    return m[1]::numeric / m[2]::numeric;
  end if;
  return null;
end;
$$;

-- So khớp trả lời ngắn: trống luôn sai; so theo giá trị số (kể cả phân số), không thì so chuỗi chuẩn hoá.
create or replace function sa_equal(a text, b text)
returns boolean language plpgsql immutable as $$
declare
  na text := sa_normalize(a);
  nb text := sa_normalize(b);
  va numeric;
  vb numeric;
begin
  if na = '' or nb = '' then return false; end if;
  if na = nb then return true; end if;
  va := sa_value(na);
  vb := sa_value(nb);
  return va is not null and vb is not null and abs(va - vb) < 0.000000001;
end;
$$;

-- Phần I: " b. " -> 'B'; không phải A–D -> ''
create or replace function mcq_norm(p text)
returns text language sql immutable as $$
  select case when x ~ '^[A-D]$' then x else '' end
  from (select upper(regexp_replace(coalesce(p, ''), '[[:space:].():]', '', 'g')) as x) t;
$$;

-- Phần II: true/false/'Đ'/'S'/'Đúng'/'Sai'/1/0 -> boolean; không rõ -> null
create or replace function tf_bool(p text)
returns boolean language sql immutable as $$
  select case
    when x in ('true', 'đ', 'Đ', 'd', 'đúng', 'Đúng', 'ĐÚNG', 'dung', '1', 't') then true
    when x in ('false', 's', 'sai', '0', 'f') then false
    else null end
  from (select lower(trim(coalesce(p, ''))) as x) t;
$$;

-- ============================================================
-- B) HÀM CHẤM PHẦN I–III DUY NHẤT
-- ============================================================
create or replace function score_objective(p_exam_id uuid, p_answers jsonb, p_method text)
returns numeric language plpgsql stable security definer as $$
declare
  v_total numeric := 0;
  q record;
  v_ans jsonb;
  v_correct int;
  v_subs int;
  v_ratio numeric;
begin
  for q in select * from questions where exam_id = p_exam_id and part <> 'essay' loop
    v_ans := coalesce(p_answers, '{}'::jsonb) -> q.id::text;

    if q.part = 'mcq' then
      if v_ans is not null and jsonb_typeof(v_ans) = 'string'
         and mcq_norm(v_ans #>> '{}') <> '' and mcq_norm(v_ans #>> '{}') = mcq_norm(q.correct_answer) then
        v_total := v_total + q.points;
      end if;

    elsif q.part = 'short_answer' then
      if v_ans is not null and jsonb_typeof(v_ans) in ('string', 'number')
         and sa_equal(v_ans #>> '{}', q.correct_answer) then
        v_total := v_total + q.points;
      end if;

    elsif q.part = 'true_false' then
      select count(*) into v_subs from jsonb_array_elements(coalesce(q.options, '[]'::jsonb));
      v_correct := 0;
      if v_ans is not null and jsonb_typeof(v_ans) = 'object' then
        select count(*) into v_correct
          from jsonb_array_elements(coalesce(q.options, '[]'::jsonb)) opt
         where tf_bool(v_ans ->> (opt->>'key')) is not null
           and tf_bool(v_ans ->> (opt->>'key')) = coalesce(tf_bool(opt->>'correct'), false);
      end if;

      if p_method = 'equal_split' then
        v_ratio := v_correct::numeric / greatest(v_subs, 1);
      else
        v_ratio := case least(v_correct, 4)
          when 0 then 0 when 1 then 0.1 when 2 then 0.25 when 3 then 0.5 else 1.0 end;
      end if;
      v_total := v_total + q.points * v_ratio;
    end if;
  end loop;
  return round(v_total, 2);
end;
$$;

-- Nộp bài: giữ nguyên toàn bộ quy trình của schema_essay.sql, chỉ thay phần chấm bằng score_objective.
drop function if exists submit_attempt(uuid, uuid, jsonb, numeric);
drop function if exists submit_attempt(uuid, uuid, jsonb);
create or replace function submit_attempt(
  p_exam_id uuid, p_student_id uuid, p_answers jsonb, p_tab_switch_count int default 0
) returns numeric language plpgsql security definer as $$
declare
  v_exam exams%rowtype;
  v_att attempts%rowtype;
  v_has_att boolean;
  v_answers jsonb;
  v_obj numeric := 0;
begin
  select * into v_exam from exams where id = p_exam_id;
  if not found then raise exception 'Không tìm thấy đề thi.'; end if;
  if not exists (select 1 from students where id = p_student_id and class_id = v_exam.class_id) then
    raise exception 'Học sinh không thuộc lớp của đề thi này.';
  end if;

  select * into v_att from attempts where exam_id = p_exam_id and student_id = p_student_id for update;
  v_has_att := found;

  if v_has_att and v_att.status = 'submitted' then
    return v_att.score;
  end if;

  v_answers := coalesce(p_answers, '{}'::jsonb);
  if v_has_att and (
    v_att.objective_locked_at is not null
    or (v_att.started_at is not null
        and now() > attempt_main_deadline(v_att.started_at, v_exam.duration_minutes, v_exam.close_at) + interval '2 minutes')
  ) then
    v_answers := coalesce(v_att.answers, '{}'::jsonb);
  end if;

  v_obj := score_objective(p_exam_id, v_answers, v_exam.scoring_method);

  if v_has_att then
    update attempts
       set answers = v_answers, status = 'submitted', submitted_at = now(),
           objective_score = v_obj, score = v_obj, essay_score = 0,
           tab_switch_count = greatest(tab_switch_count, coalesce(p_tab_switch_count, 0))
     where exam_id = p_exam_id and student_id = p_student_id;
  else
    insert into attempts (exam_id, student_id, answers, status, started_at, submitted_at,
                          objective_score, score, essay_score, tab_switch_count)
    values (p_exam_id, p_student_id, v_answers, 'submitted', now(), now(),
            v_obj, v_obj, 0, coalesce(p_tab_switch_count, 0));
  end if;

  insert into essay_answers (exam_id, question_id, student_id)
    select p_exam_id, q2.id, p_student_id from questions q2
     where q2.exam_id = p_exam_id and q2.part = 'essay'
  on conflict (question_id, student_id) do nothing;

  update essay_answers
     set status = 'graded', ai_score = 0, needs_review = false, graded_at = now(), updated_at = now(),
         ai_feedback = jsonb_build_object('comment', 'Không nộp ảnh bài làm cho câu này.')
   where exam_id = p_exam_id and student_id = p_student_id
     and coalesce(cardinality(image_paths), 0) = 0 and status in ('pending', 'error');

  return recalc_attempt_total(p_exam_id, p_student_id);
end;
$$;

-- ============================================================
-- C) CHẤM LẠI KHI GIÁO VIÊN SỬA ĐÁP ÁN / ĐIỂM / CÁCH CHẤM
-- ============================================================
create or replace function regrade_exam(p_exam_id uuid)
returns int language plpgsql security definer as $$
declare
  v_exam exams%rowtype;
  a record;
  n int := 0;
begin
  select * into v_exam from exams where id = p_exam_id;
  if not found then raise exception 'Không tìm thấy đề thi.'; end if;
  if v_exam.teacher_id is distinct from auth.uid() then
    raise exception 'Chỉ giáo viên tạo đề mới được chấm lại.';
  end if;

  for a in select student_id, answers from attempts where exam_id = p_exam_id and status = 'submitted' loop
    update attempts
       set objective_score = score_objective(p_exam_id, a.answers, v_exam.scoring_method)
     where exam_id = p_exam_id and student_id = a.student_id;
    perform recalc_attempt_total(p_exam_id, a.student_id);
    n := n + 1;
  end loop;
  return n;
end;
$$;
grant execute on function regrade_exam(uuid) to authenticated;

-- ============================================================
-- D) FILE PDF ĐỀ THI (học sinh chỉ tải được SAU KHI đã nộp bài)
-- ============================================================
alter table exams add column if not exists source_pdf_url text;                -- link tải file PDF
alter table exams add column if not exists source_pdf_path text;               -- đường dẫn trong bucket (để thay/xoá)
alter table exams add column if not exists source_pdf_generated boolean not null default false; -- true = web tự tạo từ câu hỏi

-- Bucket 'exam-files': đọc công khai theo đúng link (đường dẫn có mã ngẫu nhiên, không liệt kê được);
-- link chỉ được trả cho học sinh qua RPC bên dưới khi đã nộp bài. Bảng exams vẫn chỉ GV đọc được (RLS).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('exam-files', 'exam-files', true, 52428800, array['application/pdf'])
on conflict (id) do update
  set public = true, file_size_limit = 52428800, allowed_mime_types = array['application/pdf'];

-- Giáo viên chỉ ghi/xoá trong thư mục mang id của chính mình: exam-files/<teacher_id>/<exam_id>/...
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

-- Link PDF của 1 đề — CHỈ khi học sinh đã nộp bài đề đó; chưa nộp -> null.
create or replace function get_exam_pdf_url(p_exam_id uuid, p_student_id uuid)
returns text language sql stable security definer as $$
  select e.source_pdf_url
    from exams e
    join attempts a on a.exam_id = e.id and a.student_id = p_student_id and a.status = 'submitted'
   where e.id = p_exam_id;
$$;

-- Danh sách đề ĐÃ nộp có file PDF (cho trang chủ học sinh).
create or replace function list_submitted_exam_pdfs(p_student_id uuid)
returns table (exam_id uuid, pdf_url text) language sql stable security definer as $$
  select e.id, e.source_pdf_url
    from attempts a
    join exams e on e.id = a.exam_id
   where a.student_id = p_student_id and a.status = 'submitted'
     and e.source_pdf_url is not null and e.source_pdf_url <> '';
$$;

grant execute on function get_exam_pdf_url(uuid, uuid) to anon, authenticated;
grant execute on function list_submitted_exam_pdfs(uuid) to anon, authenticated;

-- ============================================================
-- E) (TUỲ CHỌN) CHẤM LẠI NGAY CÁC BÀI ĐÃ NỘP TRƯỚC ĐÂY THEO QUY TẮC MỚI
-- ============================================================
-- regrade_exam chỉ chạy được khi đăng nhập GV. Muốn chấm lại TẤT CẢ đề cũ một lần,
-- bỏ dấu "--" ở khối dưới rồi chạy riêng trong SQL Editor:
--
-- do $$
-- declare a record;
-- begin
--   for a in select at.exam_id, at.student_id, at.answers, e.scoring_method
--              from attempts at join exams e on e.id = at.exam_id
--             where at.status = 'submitted' loop
--     update attempts set objective_score = score_objective(a.exam_id, a.answers, a.scoring_method)
--      where exam_id = a.exam_id and student_id = a.student_id;
--     perform recalc_attempt_total(a.exam_id, a.student_id);
--   end loop;
-- end $$;
