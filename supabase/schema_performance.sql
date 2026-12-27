-- ============================================================
-- TỐI ƯU HIỆU NĂNG KHI NHIỀU HỌC SINH THI CÙNG LÚC + VÁ 2 LỖ HỔNG
-- ============================================================
-- Chạy SAU CÙNG (sau schema.sql, schema_essay.sql, schema_fix_scoring_pdf.sql,
-- schema_exam_files.sql), trong Supabase SQL Editor. Chạy lại nhiều lần vẫn an toàn.
-- Nếu sau này chạy lại một trong các file trên thì PHẢI chạy lại file này ngay sau đó.
--
-- KHÔNG xóa/sửa dữ liệu bài làm, điểm hay câu hỏi. Bản web cũ vẫn chạy được sau khi chạy file này.
--
-- Nội dung:
--  1) Index ghép cho các truy vấn hay dùng.
--  2) exams.content_version: tự tăng khi câu hỏi thay đổi -> bộ nhớ đệm luôn lấy đúng bản đề mới.
--  3) get_exam_content: nội dung đề (KHÔNG đáp án) cho API /api/exam-content lưu đệm trên Vercel.
--  4) enter_exam / get_exam_result / get_exam_solutions / student_home: gộp nhiều lượt gọi thành một.
--  5) Nhận bài nộp trễ tối đa 5 phút (trước là 2 phút) — đủ cho các lần tự thử lại khi mạng nghẽn.
--  6) Vá lỗ hổng: lấy đề trước giờ mở cổng; dò đáp án qua score_objective.
--  7) RLS: tính auth.uid() một lần mỗi truy vấn thay vì một lần mỗi dòng.
-- ============================================================

begin;

-- Dừng ngay nếu thiếu file phải chạy trước (thiếu thì trang Kết quả của học sinh sẽ báo lỗi).
do $$
begin
  if to_regprocedure('public.get_exam_files(uuid,uuid)') is null
     or to_regprocedure('public.list_submitted_exam_files(uuid)') is null
     or to_regprocedure('public.exam_solutions_open(uuid)') is null then
    raise exception 'CHƯA CHẠY supabase/schema_exam_files.sql (bản mới nhất). Hãy chạy file đó trước, rồi chạy lại file này.';
  end if;
end $$;

-- ---------- 1) INDEX ----------
-- attempts đã có sẵn index duy nhất (exam_id, student_id) do ràng buộc unique tạo ra.
create index if not exists idx_exams_class_wave on exams(class_id, wave_number);
create index if not exists idx_exams_teacher on exams(teacher_id);
create index if not exists idx_classes_teacher on classes(teacher_id);
create index if not exists idx_questions_exam_order on questions(exam_id, order_index);
create index if not exists idx_questions_exam_essay on questions(exam_id) where part = 'essay';

-- ---------- 2) PHIÊN BẢN NỘI DUNG ĐỀ ----------
alter table exams add column if not exists content_version int not null default 1;

create or replace function bump_exam_content_version()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update exams set content_version = content_version + 1
   where id in (select distinct exam_id from changed_rows);
  return null;
end;
$$;

drop trigger if exists trg_questions_version_ins on questions;
create trigger trg_questions_version_ins after insert on questions
  referencing new table as changed_rows for each statement execute function bump_exam_content_version();
drop trigger if exists trg_questions_version_upd on questions;
create trigger trg_questions_version_upd after update on questions
  referencing new table as changed_rows for each statement execute function bump_exam_content_version();
drop trigger if exists trg_questions_version_del on questions;
create trigger trg_questions_version_del after delete on questions
  referencing old table as changed_rows for each statement execute function bump_exam_content_version();

-- ---------- 3) NỘI DUNG ĐỀ (KHÔNG ĐÁP ÁN) ----------
-- Chỉ trả về khi đã tới giờ mở cổng. Phương án chỉ gồm key + html, không bao giờ kèm "correct".
create or replace function get_exam_content(p_exam_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'version', e.content_version,
    'questions', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', q.id, 'order_index', q.order_index, 'part', q.part,
               'content_html', q.content_html, 'image_url', q.image_url, 'points', q.points,
               'options', case when jsonb_typeof(q.options) = 'array' then (
                 select jsonb_agg(jsonb_build_object('key', o.v->>'key', 'html', o.v->>'html') order by o.ord)
                   from jsonb_array_elements(q.options) with ordinality as o(v, ord)
               ) end
             ) order by q.order_index)
        from questions q where q.exam_id = e.id), '[]'::jsonb))
  from exams e
  where e.id = p_exam_id and now() >= e.open_at;
$$;

-- ---------- 4) HÀM GỘP ----------
-- Vào thi: start_attempt + get_my_attempt + phiên bản đề trong 1 lượt gọi.
create or replace function enter_exam(p_exam_id uuid, p_student_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_err text;
  v_info jsonb;
begin
  v_err := start_attempt(p_exam_id, p_student_id);
  if v_err is not null then
    return jsonb_build_object('error', v_err, 'submitted', exists (
      select 1 from attempts
       where exam_id = p_exam_id and student_id = p_student_id and status = 'submitted'));
  end if;
  select to_jsonb(t) into v_info from get_my_attempt(p_exam_id, p_student_id) t;
  return v_info || jsonb_build_object('content_version',
    (select content_version from exams where id = p_exam_id));
end;
$$;

-- Trang kết quả: điểm + thông tin đề + file đính kèm (rất nhẹ, hiện điểm ngay).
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

-- Đáp án + lời giải, CHỈ khi học sinh đã nộp bài VÀ đã qua giờ đóng cổng. Không gửi lại đề bài (máy học sinh đã có).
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

-- Điều kiện vào thi: chỉ đọc cột cần thiết; chọn đợt trước theo thứ tự cố định.
create or replace function can_take_exam(p_exam_id uuid, p_student_id uuid)
returns boolean language sql stable set search_path = public as $$
  select case
    when e.wave_number <= 1 or not e.requires_previous_wave then true
    when p.id is null then true
    else coalesce((select a.status = 'submitted' from attempts a
                    where a.exam_id = p.id and a.student_id = p_student_id), false)
  end
  from exams e
  left join lateral (
    select x.id from exams x
     where x.class_id = e.class_id and x.wave_number = e.wave_number - 1
     order by x.created_at, x.id limit 1
  ) p on true
  where e.id = p_exam_id;
$$;

-- Trang chủ học sinh: 5 lượt gọi -> 1, không còn truy vấn lặp theo từng đề.
create or replace function student_home(p_student_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_class uuid;
  v_paid boolean;
  v_exams jsonb;
  v_progress jsonb;
  v_files jsonb;
  v_info jsonb;
begin
  select class_id, tuition_paid into v_class, v_paid from students where id = p_student_id;
  if not found then return null; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'exam_id', e.id, 'title', e.title, 'wave_number', e.wave_number,
           'duration_minutes', e.duration_minutes, 'open_at', e.open_at, 'close_at', e.close_at,
           'attempt_status', coalesce(a.status, 'not_started'),
           'eligible', e.wave_number <= 1 or not e.requires_previous_wave or p.id is null
                       or coalesce(pa.status = 'submitted', false)
         ) order by e.wave_number), '[]'::jsonb)
    into v_exams
    from exams e
    left join attempts a on a.exam_id = e.id and a.student_id = p_student_id
    left join lateral (
      select x.id from exams x
       where x.class_id = e.class_id and x.wave_number = e.wave_number - 1
       order by x.created_at, x.id limit 1
    ) p on true
    left join attempts pa on pa.exam_id = p.id and pa.student_id = p_student_id
   where e.class_id = v_class;

  select coalesce(jsonb_agg(jsonb_build_object(
           'exam_id', e.id, 'title', e.title, 'wave_number', e.wave_number, 'score', a.score,
           'max_points', coalesce(m.max_points, 0), 'submitted_at', a.submitted_at
         ) order by e.wave_number), '[]'::jsonb)
    into v_progress
    from attempts a
    join exams e on e.id = a.exam_id
    left join (
      select q.exam_id, sum(q.points) as max_points from questions q
       where q.exam_id in (select exam_id from attempts where student_id = p_student_id)
       group by q.exam_id
    ) m on m.exam_id = e.id
   where a.student_id = p_student_id and a.status = 'submitted' and a.score is not null;

  select coalesce(jsonb_agg(to_jsonb(f)), '[]'::jsonb) into v_files from list_submitted_exam_files(p_student_id) f;
  select to_jsonb(i) into v_info from get_class_public_info(v_class) i limit 1;

  return jsonb_build_object('exams', v_exams, 'progress', v_progress, 'files', v_files,
                            'tuition_paid', v_paid, 'public_info', v_info);
end;
$$;

-- ---------- 5) LƯU TẠM / KHÓA / NỘP BÀI: nhận trễ tối đa 5 phút ----------
create or replace function late_submit_allowance()
returns interval language sql immutable as $$ select interval '5 minutes' $$;

create or replace function save_attempt_progress(p_exam_id uuid, p_student_id uuid, p_answers jsonb)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update attempts a
     set answers = coalesce(p_answers, '{}'::jsonb)
    from exams e
   where e.id = a.exam_id and a.exam_id = p_exam_id and a.student_id = p_student_id
     and a.status = 'in_progress' and a.objective_locked_at is null
     and now() <= attempt_main_deadline(a.started_at, e.duration_minutes, e.close_at) + late_submit_allowance();
  return found;
end;
$$;

create or replace function lock_objective_answers(
  p_exam_id uuid, p_student_id uuid, p_answers jsonb, p_tab_switch_count int default 0
) returns boolean language plpgsql security definer set search_path = public as $$
begin
  update attempts a
     set answers = case
           when now() <= attempt_main_deadline(a.started_at, e.duration_minutes, e.close_at) + late_submit_allowance()
           then coalesce(p_answers, a.answers) else a.answers end,
         objective_locked_at = now(),
         tab_switch_count = greatest(a.tab_switch_count, coalesce(p_tab_switch_count, 0))
    from exams e
   where e.id = a.exam_id and a.exam_id = p_exam_id and a.student_id = p_student_id
     and a.status = 'in_progress' and a.objective_locked_at is null;
  return found;
end;
$$;

-- Chấm Phần I–III: quy tắc GIỮ NGUYÊN như schema_fix_scoring_pdf.sql, chỉ đọc đúng cột cần dùng
-- (không kéo nội dung đề có ảnh và lời giải).
create or replace function score_objective(p_exam_id uuid, p_answers jsonb, p_method text)
returns numeric language plpgsql stable security definer set search_path = public as $$
declare
  v_total numeric := 0;
  q record;
  v_ans jsonb;
  v_correct int;
  v_subs int;
  v_ratio numeric;
begin
  for q in select id, part, options, correct_answer, points
             from questions where exam_id = p_exam_id and part <> 'essay' loop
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

-- Nộp bài: gọi lại bao nhiêu lần cũng cho cùng một kết quả.
--  * Dòng bài làm được tạo bằng "on conflict do nothing" rồi khóa (for update) -> 2 lượt nộp cùng lúc
--    không tạo bản ghi trùng.
--  * ĐÃ nộp rồi thì trả lại điểm cũ, KHÔNG ghi đè (tránh sửa đáp án sau khi xem lời giải).
create or replace function submit_attempt(
  p_exam_id uuid, p_student_id uuid, p_answers jsonb, p_tab_switch_count int default 0
) returns numeric language plpgsql security definer set search_path = public as $$
declare
  v_class uuid;
  v_duration int;
  v_open timestamptz;
  v_close timestamptz;
  v_method text;
  v_att attempts%rowtype;
  v_answers jsonb;
  v_obj numeric := 0;
begin
  select class_id, duration_minutes, open_at, close_at, scoring_method
    into v_class, v_duration, v_open, v_close, v_method
    from exams where id = p_exam_id;
  if not found then raise exception 'Không tìm thấy đề thi.'; end if;
  if not exists (select 1 from students where id = p_student_id and class_id = v_class) then
    raise exception 'Học sinh không thuộc lớp của đề thi này.';
  end if;
  if now() < v_open then raise exception 'Cổng thi chưa mở.'; end if;

  insert into attempts (exam_id, student_id, status, started_at)
  values (p_exam_id, p_student_id, 'in_progress', now())
  on conflict (exam_id, student_id) do nothing;

  select * into v_att from attempts where exam_id = p_exam_id and student_id = p_student_id for update;
  if v_att.status = 'submitted' then return v_att.score; end if;

  v_answers := coalesce(p_answers, '{}'::jsonb);
  -- Đã khóa phần trắc nghiệm, hoặc nộp quá hạn cho phép: chỉ dùng đáp án đã lưu trên máy chủ.
  if v_att.objective_locked_at is not null
     or (v_att.started_at is not null
         and now() > attempt_main_deadline(v_att.started_at, v_duration, v_close) + late_submit_allowance())
  then
    v_answers := coalesce(v_att.answers, '{}'::jsonb);
  end if;

  v_obj := score_objective(p_exam_id, v_answers, v_method);

  update attempts
     set answers = v_answers, status = 'submitted', submitted_at = now(),
         objective_score = v_obj, score = v_obj, essay_score = 0,
         tab_switch_count = greatest(tab_switch_count, coalesce(p_tab_switch_count, 0))
   where id = v_att.id;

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

-- ---------- 6) VÁ LỖ HỔNG ----------
-- a) Trước đây gọi get_exam_questions là lấy được đề kể cả khi CHƯA tới giờ mở cổng.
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

-- b) score_objective chỉ để submit_attempt / regrade_exam gọi bên trong máy chủ. Nếu để trình duyệt
--    gọi được thì học sinh có thể thử từng phương án để dò đáp án khi đang thi.
revoke execute on function score_objective(uuid, jsonb, text) from public, anon, authenticated;
revoke execute on function bump_exam_content_version() from public, anon, authenticated;
-- Tính lại tổng điểm: chỉ giáo viên (trang chấm tự luận) và API máy chủ dùng.
revoke execute on function recalc_attempt_total(uuid, uuid) from public, anon;
grant execute on function recalc_attempt_total(uuid, uuid) to authenticated, service_role;

grant execute on function get_exam_content(uuid) to anon, authenticated;
grant execute on function enter_exam(uuid, uuid) to anon, authenticated;
grant execute on function get_exam_result(uuid, uuid) to anon, authenticated;
grant execute on function get_exam_solutions(uuid, uuid) to anon, authenticated;
grant execute on function student_home(uuid) to anon, authenticated;

-- ---------- 7) RLS ----------
-- Quyền GIỮ NGUYÊN (giáo viên chỉ thấy dữ liệu của mình). "(select auth.uid())" chỉ tính 1 lần cho cả
-- truy vấn; "to authenticated" loại khách chưa đăng nhập ngay từ đầu.
drop policy if exists teacher_self on teachers;
create policy teacher_self on teachers for select to authenticated using ((select auth.uid()) = id);
drop policy if exists teacher_self_insert on teachers;
create policy teacher_self_insert on teachers for insert to authenticated with check ((select auth.uid()) = id);
drop policy if exists teacher_own_classes on classes;
create policy teacher_own_classes on classes for all to authenticated using ((select auth.uid()) = teacher_id);
drop policy if exists teacher_own_students on students;
create policy teacher_own_students on students for all to authenticated using (
  class_id in (select id from classes where teacher_id = (select auth.uid()))
);
drop policy if exists teacher_own_exams on exams;
create policy teacher_own_exams on exams for all to authenticated using ((select auth.uid()) = teacher_id);
drop policy if exists teacher_own_questions on questions;
create policy teacher_own_questions on questions for all to authenticated using (
  exam_id in (select id from exams where teacher_id = (select auth.uid()))
);
drop policy if exists teacher_own_attempts on attempts;
create policy teacher_own_attempts on attempts for select to authenticated using (
  exam_id in (select id from exams where teacher_id = (select auth.uid()))
);
drop policy if exists teacher_select_essay on essay_answers;
create policy teacher_select_essay on essay_answers for select to authenticated using (
  exam_id in (select id from exams where teacher_id = (select auth.uid()))
);
drop policy if exists teacher_update_essay on essay_answers;
create policy teacher_update_essay on essay_answers for update to authenticated using (
  exam_id in (select id from exams where teacher_id = (select auth.uid()))
) with check (
  exam_id in (select id from exams where teacher_id = (select auth.uid()))
);

commit;

analyze exams;
analyze questions;
analyze attempts;

-- Báo PostgREST nạp lại danh sách hàm ngay.
notify pgrst, 'reload schema';
