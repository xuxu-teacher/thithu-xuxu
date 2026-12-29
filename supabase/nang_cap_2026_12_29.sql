-- ============================================================
-- NÂNG CẤP THI THỬ (29/12/2026): chế độ mở đáp án, nộp bài chống trùng, đảo đề, chống gian lận,
-- kho câu tương tự
-- ============================================================
-- Cách chạy: Supabase -> SQL Editor -> New query -> dán TOÀN BỘ file này -> Run.
-- Chạy SAU CÙNG (sau sua_loi_2026_12_27.sql). Chạy lại nhiều lần vẫn an toàn.
-- KHÔNG xóa/sửa bài làm, điểm, câu hỏi, học sinh. Lỗi giữa chừng thì tự hoàn tác toàn bộ.
-- Nếu sau này chạy lại một file SQL cũ thì PHẢI chạy lại file này ngay sau đó.
-- ============================================================
begin;

do $$
begin
  if to_regprocedure('public.enter_exam(uuid,uuid)') is null
     or to_regprocedure('public.late_submit_allowance()') is null
     or to_regprocedure('public.exam_solutions_open_at(uuid)') is null then
    raise exception 'Hãy chạy supabase/sua_loi_2026_12_27.sql và supabase/schema_performance.sql trước, rồi chạy lại file này.';
  end if;
end $$;

-- ---------- 1) CỘT CẤU HÌNH ----------
alter table exams add column if not exists answer_reveal_mode text not null default 'AFTER_EXAM_DEADLINE';
alter table exams drop constraint if exists exams_answer_reveal_mode_check;
alter table exams add constraint exams_answer_reveal_mode_check
  check (answer_reveal_mode in ('IMMEDIATE_AFTER_SUBMIT', 'AFTER_EXAM_DEADLINE'));
alter table exams add column if not exists shuffle_questions boolean not null default false;
alter table exams add column if not exists shuffle_options boolean not null default false;
alter table exams add column if not exists require_fullscreen boolean not null default false;
alter table exams add column if not exists max_violations int not null default 0; -- 0 = chỉ ghi nhận
alter table exams drop constraint if exists exams_max_violations_check;
alter table exams add constraint exams_max_violations_check check (max_violations between 0 and 50);

alter table attempts add column if not exists submit_key text; -- khóa chống trùng của lần nộp được ghi nhận

-- ---------- 2) KHI NÀO ĐƯỢC XEM ĐIỂM, ĐÁP ÁN, LỜI GIẢI ----------
-- Mọi hàm trả đáp án/lời giải/điểm đều hỏi hàm này VÀ tự kiểm tra học sinh đã nộp bài.
create or replace function exam_solutions_open(p_exam_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select e.answer_reveal_mode = 'IMMEDIATE_AFTER_SUBMIT' from exams e where e.id = p_exam_id), false)
      or coalesce(now() >= exam_solutions_open_at(p_exam_id), false);
$$;

-- File chỉ đề + file lời giải: cùng mở theo chế độ trên.
create or replace function get_exam_files(p_exam_id uuid, p_student_id uuid)
returns table (has_submitted boolean, source_url text, solution_url text)
language sql stable security definer set search_path = public as $$
  select s.ok,
         case when s.ok and o.ok then nullif(e.source_pdf_url, '') end,
         case when s.ok and o.ok then nullif(e.solution_pdf_url, '') end
    from exams e
    cross join lateral (select student_has_submitted(e.id, p_student_id) as ok) s
    cross join lateral (select exam_solutions_open(e.id) as ok) o
   where e.id = p_exam_id;
$$;

drop function if exists list_submitted_exam_files(uuid);
create or replace function list_submitted_exam_files(p_student_id uuid)
returns table (exam_id uuid, source_url text, solution_url text, opened boolean)
language sql stable security definer set search_path = public as $$
  select e.id, case when o.ok then nullif(e.source_pdf_url, '') end,
         case when o.ok then nullif(e.solution_pdf_url, '') end, o.ok
    from attempts a
    join exams e on e.id = a.exam_id
    cross join lateral (select exam_solutions_open(e.id) as ok) o
   where a.student_id = p_student_id and (a.status = 'submitted' or a.submitted_at is not null);
$$;
grant execute on function list_submitted_exam_files(uuid) to anon, authenticated;

create or replace function get_exam_pdf_url(p_exam_id uuid, p_student_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select f.source_url from get_exam_files(p_exam_id, p_student_id) f;
$$;
create or replace function list_submitted_exam_pdfs(p_student_id uuid)
returns table (exam_id uuid, pdf_url text) language sql stable security definer set search_path = public as $$
  select f.exam_id, f.source_url from list_submitted_exam_files(p_student_id) f where f.source_url is not null;
$$;

create or replace function get_exam_result(p_exam_id uuid, p_student_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v jsonb;
begin
  select jsonb_build_object(
           'title', e.title, 'scoring_method', e.scoring_method, 'content_version', e.content_version,
           'shuffled', e.shuffle_questions or e.shuffle_options,
           'solutions_open', o.ok, 'solutions_open_at', exam_solutions_open_at(e.id),
           'attempt', (select jsonb_build_object('status', a.status, 'answers', a.answers,
                              'submitted_at', a.submitted_at, 'score', case when o.ok then a.score end,
                              'objective_score', case when o.ok then a.objective_score end,
                              'essay_score', case when o.ok then a.essay_score end)
                         from attempts a where a.exam_id = e.id and a.student_id = p_student_id),
           'files', (select to_jsonb(f) from get_exam_files(e.id, p_student_id) f))
    into v
    from exams e cross join lateral (select exam_solutions_open(e.id) as ok) o
   where e.id = p_exam_id;
  return v;
end;
$$;

create or replace function get_my_attempt(p_exam_id uuid, p_student_id uuid)
returns table (
  status text, answers jsonb, score numeric, submitted_at timestamptz,
  started_at timestamptz, objective_locked_at timestamptz,
  objective_score numeric, essay_score numeric,
  main_deadline timestamptz, final_deadline timestamptz, server_now timestamptz,
  has_essay boolean, grace_minutes int
) language sql security definer set search_path = public as $$
  select a.status, a.answers, case when o.ok then a.score end, a.submitted_at,
         a.started_at, a.objective_locked_at,
         case when o.ok then a.objective_score end, case when o.ok then a.essay_score end,
         attempt_main_deadline(a.started_at, e.duration_minutes, e.close_at),
         attempt_main_deadline(a.started_at, e.duration_minutes, e.close_at)
           + case when x.has_essay then make_interval(mins => e.essay_grace_minutes) else interval '0' end,
         now(), x.has_essay, e.essay_grace_minutes
  from attempts a
  join exams e on e.id = a.exam_id
  cross join lateral (select exam_solutions_open(e.id) as ok) o
  cross join lateral (
    select exists (select 1 from questions q where q.exam_id = e.id and q.part = 'essay') as has_essay
  ) x
  where a.exam_id = p_exam_id and a.student_id = p_student_id;
$$;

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
   where a.student_id = p_student_id and a.status = 'submitted' and a.score is not null
     and exam_solutions_open(e.id);

  select coalesce(jsonb_agg(to_jsonb(f)), '[]'::jsonb) into v_files from list_submitted_exam_files(p_student_id) f;
  select to_jsonb(i) into v_info from get_class_public_info(v_class) i limit 1;

  return jsonb_build_object('exams', v_exams, 'progress', v_progress, 'files', v_files,
                            'tuition_paid', v_paid, 'public_info', v_info);
end;
$$;

create or replace function get_student_progress(p_student_id uuid)
returns table (exam_id uuid, title text, wave_number int, score numeric, max_points numeric, submitted_at timestamptz)
language sql security definer set search_path = public as $$
  select e.id, e.title, e.wave_number, a.score,
    (select coalesce(sum(q.points), 0) from questions q where q.exam_id = e.id) as max_points,
    a.submitted_at
  from attempts a
  join exams e on e.id = a.exam_id
  where a.student_id = p_student_id and a.status = 'submitted' and a.score is not null
    and exam_solutions_open(e.id)
  order by e.wave_number asc;
$$;

-- ---------- 3) VÀO THI: kèm cấu hình đảo đề, chống gian lận ----------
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
  return v_info || (
    select jsonb_build_object(
             'content_version', e.content_version,
             'shuffle_questions', e.shuffle_questions, 'shuffle_options', e.shuffle_options,
             'require_fullscreen', e.require_fullscreen, 'max_violations', e.max_violations,
             'tab_switch_count', a.tab_switch_count)
      from exams e join attempts a on a.exam_id = e.id and a.student_id = p_student_id
     where e.id = p_exam_id);
end;
$$;

-- Chỉ ghi nhận trong lúc đang làm bài.
create or replace function report_tab_switch(p_exam_id uuid, p_student_id uuid, p_count int)
returns void language sql security definer set search_path = public as $$
  update attempts set tab_switch_count = greatest(tab_switch_count, least(coalesce(p_count, 0), 999))
  where exam_id = p_exam_id and student_id = p_student_id and status = 'in_progress';
$$;

-- ---------- 4) NỘP BÀI ----------
-- Quy tắc chấm và nhận trễ GIỮ NGUYÊN; chỉ không trả điểm khi chưa tới giờ mở đáp án.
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
  if v_att.status = 'submitted' then
    return case when exam_solutions_open(p_exam_id) then v_att.score end;
  end if;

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

  v_obj := recalc_attempt_total(p_exam_id, p_student_id);
  return case when exam_solutions_open(p_exam_id) then v_obj end; -- chưa tới giờ mở: chỉ xác nhận đã nộp
end;
$$;

-- Nộp bài kèm khóa chống trùng. Gọi lại bao nhiêu lần cũng chỉ ghi nhận lần đầu.
--   duplicate = true : bài đã được ghi nhận từ trước
--   same_key  = false: lần ghi nhận đó đến từ thiết bị/tab khác
create or replace function submit_exam(
  p_exam_id uuid, p_student_id uuid, p_answers jsonb, p_idempotency_key text, p_tab_switch_count int default 0
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_key text := left(nullif(trim(p_idempotency_key), ''), 80);
  v_status text;
  v_saved_key text;
  v_at timestamptz;
begin
  if v_key is null then raise exception 'Thiếu khóa nộp bài.'; end if;
  select status into v_status from attempts
   where exam_id = p_exam_id and student_id = p_student_id for update;
  if v_status is distinct from 'submitted' then
    perform submit_attempt(p_exam_id, p_student_id, p_answers, p_tab_switch_count);
    update attempts set submit_key = v_key
     where exam_id = p_exam_id and student_id = p_student_id and submit_key is null;
  end if;
  select submit_key, submitted_at into v_saved_key, v_at from attempts
   where exam_id = p_exam_id and student_id = p_student_id;
  return jsonb_build_object('submitted', true, 'submitted_at', v_at,
    'duplicate', coalesce(v_status = 'submitted', false),
    'same_key', coalesce(v_saved_key = v_key, false));
end;
$$;
grant execute on function submit_exam(uuid, uuid, jsonb, text, int) to anon, authenticated;

-- Cô cho làm lại (đổi trạng thái về đang làm) thì bỏ khóa cũ để lần nộp mới được ghi nhận.
create or replace function clear_submit_key()
returns trigger language plpgsql set search_path = public as $$
begin
  new.submit_key := null;
  return new;
end;
$$;
drop trigger if exists trg_attempts_clear_submit_key on attempts;
create trigger trg_attempts_clear_submit_key before update of status on attempts
  for each row when (old.status = 'submitted' and new.status <> 'submitted') execute function clear_submit_key();

-- ---------- 5) KHO CÂU TƯƠNG TỰ ----------
-- Câu AI đã sinh được giữ lại cho bạn khác luyện, đỡ tốn lượt AI miễn phí. Bật RLS và không tạo policy:
-- chỉ API máy chủ (/api/similar) đọc/ghi được.
create table if not exists similar_variants (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references questions(id) on delete cascade,
  payload jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_similar_variants_question on similar_variants(question_id);
alter table similar_variants enable row level security;
revoke all on similar_variants from anon, authenticated;
grant all on similar_variants to service_role;

commit;
notify pgrst, 'reload schema';

-- ---------- TỰ KIỂM TRA: mọi dòng phải là OK ----------
select case when co then 'OK' else 'THIẾU' end as ket_qua, ten from (
  select 'exams.' || c as ten, exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'exams' and column_name = c) as co
    from unnest(array['answer_reveal_mode','shuffle_questions','shuffle_options','require_fullscreen','max_violations']) c
  union all select 'hàm submit_exam', to_regprocedure('public.submit_exam(uuid,uuid,jsonb,text,int)') is not null
  union all select 'bảng similar_variants', to_regclass('public.similar_variants') is not null
) t order by 1 desc, 2;
