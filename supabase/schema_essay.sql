-- ============================================================
-- ĐỀ THI 4 PHẦN (KHỐI 10, 11) — PHẦN IV TỰ LUẬN, HỌC SINH TẢI ẢNH BÀI LÀM, AI CHẤM
-- ============================================================
-- Chạy SAU schema.sql, trong Supabase SQL Editor. An toàn khi chạy lại nhiều lần.
--
-- Nội dung:
--  1) Cho phép dạng câu 'essay' (tự luận) trong bảng questions.
--  2) Cột mới: exams.essay_grace_minutes, attempts.objective_score / essay_score /
--     objective_locked_at.
--  3) Bảng essay_answers: ảnh bài làm + điểm/nhận xét AI + điểm giáo viên sửa.
--  4) Bucket Storage 'essay-images' (riêng tư — chỉ máy chủ đọc/ghi bằng service role).
--  5) Viết lại các RPC làm bài: start_attempt, submit_attempt, get_my_attempt và
--     thêm save_attempt_progress, lock_objective_answers, recalc_attempt_total.
--
-- Các chỗ sửa lỗi cũ đi kèm:
--  - Tải lại trang không còn được "đếm giờ lại từ đầu" (giữ nguyên started_at).
--  - Bài làm được lưu tạm liên tục — mở camera trên điện thoại làm trang tải lại
--    vẫn không mất đáp án đã chọn.
--  - Đã nộp rồi thì gọi nộp lại không chấm lại (chặn sửa đáp án sau khi xem lời giải).
--  - Câu trả lời ngắn: chấp nhận dấu phẩy thập phân (0,5 = 0.5), bỏ khoảng trắng,
--    so sánh theo giá trị số (2,50 = 2,5); đáp án trống không bao giờ được tính đúng.
-- ============================================================

-- ---------- 1) DẠNG CÂU TỰ LUẬN ----------
alter table questions drop constraint if exists questions_part_check;
alter table questions add constraint questions_part_check
  check (part in ('mcq','true_false','short_answer','essay'));

-- ---------- 2) CỘT MỚI ----------
-- Số phút cộng thêm SAU khi hết giờ làm bài, chỉ để chụp/tải ảnh Phần IV
-- (phần trắc nghiệm đã khóa). Chỉ áp dụng cho đề có câu tự luận.
alter table exams add column if not exists essay_grace_minutes int not null default 10;
alter table exams drop constraint if exists exams_essay_grace_minutes_check;
alter table exams add constraint exams_essay_grace_minutes_check
  check (essay_grace_minutes between 0 and 60);

alter table attempts add column if not exists objective_score numeric;      -- điểm Phần I–III
alter table attempts add column if not exists essay_score numeric;          -- điểm Phần IV
alter table attempts add column if not exists objective_locked_at timestamptz; -- lúc khóa phần TN

-- ---------- 3) BẢNG BÀI LÀM TỰ LUẬN ----------
create table if not exists essay_answers (
  id uuid primary key default uuid_generate_v4(),
  exam_id uuid not null references exams(id) on delete cascade,
  question_id uuid not null references questions(id) on delete cascade,
  student_id uuid not null references students(id) on delete cascade,
  image_paths text[] not null default '{}',     -- đường dẫn trong bucket essay-images
  status text not null default 'pending'
    check (status in ('pending','grading','graded','error')),
  ai_score numeric,
  ai_feedback jsonb,          -- {transcript, steps[], errors[], comment, confidence, readable}
  ai_model text,
  needs_review boolean not null default false,  -- AI không chắc chắn -> GV nên xem lại
  error_message text,
  grading_started_at timestamptz,
  graded_at timestamptz,
  teacher_score numeric,      -- GV sửa điểm (ưu tiên hơn ai_score)
  teacher_comment text,
  updated_at timestamptz not null default now(),
  unique (question_id, student_id)
);
create index if not exists idx_essay_answers_exam on essay_answers(exam_id);
create index if not exists idx_essay_answers_student on essay_answers(exam_id, student_id);

alter table essay_answers enable row level security;
-- Giáo viên xem/sửa điểm bài tự luận trong đề của mình. Học sinh KHÔNG truy cập
-- trực tiếp (đi qua API máy chủ /api/essay dùng service role).
drop policy if exists teacher_select_essay on essay_answers;
create policy teacher_select_essay on essay_answers for select using (
  exam_id in (select id from exams where teacher_id = auth.uid())
);
drop policy if exists teacher_update_essay on essay_answers;
create policy teacher_update_essay on essay_answers for update using (
  exam_id in (select id from exams where teacher_id = auth.uid())
) with check (
  exam_id in (select id from exams where teacher_id = auth.uid())
);

-- ---------- 4) BUCKET ẢNH BÀI LÀM (riêng tư) ----------
-- Không tạo policy nào cho anon/authenticated: chỉ service role (API máy chủ)
-- đọc/ghi được; người xem nhận link có hạn (signed URL) do máy chủ cấp.
insert into storage.buckets (id, name, public)
values ('essay-images', 'essay-images', false)
on conflict (id) do nothing;

-- ============================================================
-- 5) HÀM HỖ TRỢ
-- ============================================================

-- Hạn làm phần trắc nghiệm: theo thời lượng đề, và không quá giờ đóng cổng
-- (trừ khi đang làm bù — bắt đầu sau giờ đóng cổng).
create or replace function attempt_main_deadline(p_started timestamptz, p_duration int, p_close timestamptz)
returns timestamptz language sql immutable as $$
  select case
    when p_started is null then null
    when p_close > p_started then least(p_close, p_started + make_interval(mins => p_duration))
    else p_started + make_interval(mins => p_duration)
  end;
$$;

-- So sánh đáp án trả lời ngắn: bỏ khoảng trắng, không phân biệt hoa/thường,
-- dấu phẩy thập phân = dấu chấm, dấu trừ unicode = '-', số so theo giá trị.
create or replace function sa_equal(a text, b text)
returns boolean language plpgsql immutable as $$
declare
  na text;
  nb text;
  num_re constant text := '^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)$';
begin
  na := lower(regexp_replace(replace(replace(replace(coalesce(a, ''), ',', '.'), '−', '-'), '–', '-'), '\s+', '', 'g'));
  nb := lower(regexp_replace(replace(replace(replace(coalesce(b, ''), ',', '.'), '−', '-'), '–', '-'), '\s+', '', 'g'));
  if na = '' or nb = '' then return false; end if;
  if na = nb then return true; end if;
  if na ~ num_re and nb ~ num_re then
    return na::numeric = nb::numeric;
  end if;
  return false;
end;
$$;

-- Tính lại tổng điểm = Phần I–III + Phần IV (điểm GV nếu đã sửa, không thì điểm AI).
create or replace function recalc_attempt_total(p_exam_id uuid, p_student_id uuid)
returns numeric language plpgsql security definer as $$
declare
  v_essay numeric;
  v_score numeric;
begin
  select coalesce(sum(least(greatest(coalesce(ea.teacher_score, ea.ai_score, 0), 0), q.points)), 0)
    into v_essay
    from essay_answers ea
    join questions q on q.id = ea.question_id and q.part = 'essay'
    where ea.exam_id = p_exam_id and ea.student_id = p_student_id;

  update attempts
     set objective_score = coalesce(objective_score, score, 0),
         essay_score = round(v_essay, 2),
         score = round(coalesce(objective_score, score, 0) + v_essay, 2)
   where exam_id = p_exam_id and student_id = p_student_id and status = 'submitted'
   returning score into v_score;
  return v_score;
end;
$$;

-- Thêm/xóa 1 ảnh vào bài tự luận — CHỈ máy chủ (service role) gọi được.
create or replace function essay_append_image(
  p_exam_id uuid, p_question_id uuid, p_student_id uuid, p_path text, p_max int
) returns int language plpgsql security definer as $$
declare
  v_count int;
begin
  insert into essay_answers (exam_id, question_id, student_id)
  values (p_exam_id, p_question_id, p_student_id)
  on conflict (question_id, student_id) do nothing;

  update essay_answers
     set image_paths = array_append(image_paths, p_path), updated_at = now()
   where question_id = p_question_id and student_id = p_student_id
     and coalesce(cardinality(image_paths), 0) < p_max
   returning cardinality(image_paths) into v_count;
  return coalesce(v_count, -1);   -- -1: đã đủ số ảnh tối đa
end;
$$;

create or replace function essay_remove_image(p_question_id uuid, p_student_id uuid, p_path text)
returns boolean language plpgsql security definer as $$
begin
  update essay_answers
     set image_paths = array_remove(image_paths, p_path), updated_at = now()
   where question_id = p_question_id and student_id = p_student_id
     and p_path = any(image_paths);
  return found;
end;
$$;

revoke execute on function essay_append_image(uuid, uuid, uuid, text, int) from public, anon, authenticated;
revoke execute on function essay_remove_image(uuid, uuid, text) from public, anon, authenticated;
grant execute on function essay_append_image(uuid, uuid, uuid, text, int) to service_role;
grant execute on function essay_remove_image(uuid, uuid, text) to service_role;

-- ============================================================
-- 6) RPC LÀM BÀI (viết lại)
-- ============================================================

-- Bắt đầu / tiếp tục làm bài. Đang làm dở (in_progress) thì GIỮ NGUYÊN giờ
-- bắt đầu — tải lại trang không được cộng thêm thời gian.
create or replace function start_attempt(p_exam_id uuid, p_student_id uuid)
returns text language plpgsql security definer as $$
declare
  v_exam exams%rowtype;
  v_is_catchup boolean;
begin
  select * into v_exam from exams where id = p_exam_id;
  if not found then return 'Không tìm thấy đề thi.'; end if;
  if not exists (select 1 from students where id = p_student_id and class_id = v_exam.class_id) then
    return 'Bạn không thuộc lớp của đề thi này.';
  end if;
  if now() < v_exam.open_at then return 'Cổng thi chưa mở.'; end if;
  if not can_take_exam(p_exam_id, p_student_id) then
    return 'Bạn chưa hoàn thành đợt thi trước nên chưa đủ điều kiện thi đợt này.';
  end if;
  if exists (
    select 1 from attempts where exam_id = p_exam_id and student_id = p_student_id and status = 'submitted'
  ) then
    return 'Bạn đã nộp bài đợt thi này rồi.';
  end if;

  v_is_catchup := now() > v_exam.close_at;

  insert into attempts (exam_id, student_id, status, started_at, is_catchup)
  values (p_exam_id, p_student_id, 'in_progress', now(), v_is_catchup)
  on conflict (exam_id, student_id) do update
    set started_at = case when attempts.status = 'in_progress' and attempts.started_at is not null
                          then attempts.started_at else now() end,
        is_catchup = case when attempts.status = 'in_progress' and attempts.started_at is not null
                          then attempts.is_catchup else v_is_catchup end,
        objective_locked_at = case when attempts.status = 'in_progress' then attempts.objective_locked_at else null end,
        status = 'in_progress';

  return null;
end;
$$;

-- Lưu tạm đáp án Phần I–III trong lúc làm (gọi định kỳ từ trình duyệt).
create or replace function save_attempt_progress(p_exam_id uuid, p_student_id uuid, p_answers jsonb)
returns boolean language plpgsql security definer as $$
begin
  update attempts a
     set answers = coalesce(p_answers, '{}'::jsonb)
    from exams e
   where e.id = a.exam_id and a.exam_id = p_exam_id and a.student_id = p_student_id
     and a.status = 'in_progress' and a.objective_locked_at is null
     and now() <= attempt_main_deadline(a.started_at, e.duration_minutes, e.close_at) + interval '2 minutes';
  return found;
end;
$$;

-- Hết giờ làm bài (đề có tự luận): lưu đáp án lần cuối rồi KHÓA Phần I–III,
-- học sinh chỉ còn được tải ảnh Phần IV trong thời gian cộng thêm.
create or replace function lock_objective_answers(
  p_exam_id uuid, p_student_id uuid, p_answers jsonb, p_tab_switch_count int default 0
) returns boolean language plpgsql security definer as $$
begin
  update attempts a
     set answers = case
           when now() <= attempt_main_deadline(a.started_at, e.duration_minutes, e.close_at) + interval '2 minutes'
           then coalesce(p_answers, a.answers) else a.answers end,
         objective_locked_at = now(),
         tab_switch_count = greatest(a.tab_switch_count, coalesce(p_tab_switch_count, 0))
    from exams e
   where e.id = a.exam_id and a.exam_id = p_exam_id and a.student_id = p_student_id
     and a.status = 'in_progress' and a.objective_locked_at is null;
  return found;
end;
$$;

-- Nộp bài: chấm Phần I–III tại máy chủ; Phần IV được AI chấm sau (API /api/essay),
-- điểm tự cộng vào tổng qua recalc_attempt_total.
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
  q record;
  v_ans jsonb;
  v_correct_count int;
  v_total_subs int;
  v_ratio numeric;
begin
  select * into v_exam from exams where id = p_exam_id;
  if not found then raise exception 'Không tìm thấy đề thi.'; end if;
  if not exists (select 1 from students where id = p_student_id and class_id = v_exam.class_id) then
    raise exception 'Học sinh không thuộc lớp của đề thi này.';
  end if;

  select * into v_att from attempts where exam_id = p_exam_id and student_id = p_student_id for update;
  v_has_att := found;

  -- Đã nộp rồi: không chấm lại (tránh nộp lại sau khi đã xem đáp án).
  if v_has_att and v_att.status = 'submitted' then
    return v_att.score;
  end if;

  v_answers := coalesce(p_answers, '{}'::jsonb);
  -- Đã khóa phần trắc nghiệm, hoặc nộp quá hạn: chỉ dùng đáp án đã lưu trên máy chủ.
  if v_has_att and (
    v_att.objective_locked_at is not null
    or (v_att.started_at is not null
        and now() > attempt_main_deadline(v_att.started_at, v_exam.duration_minutes, v_exam.close_at) + interval '2 minutes')
  ) then
    v_answers := coalesce(v_att.answers, '{}'::jsonb);
  end if;

  for q in select * from questions where exam_id = p_exam_id and part <> 'essay' loop
    v_ans := v_answers -> q.id::text;

    if q.part = 'mcq' then
      if v_ans is not null and jsonb_typeof(v_ans) = 'string' and (v_ans #>> '{}') = q.correct_answer then
        v_obj := v_obj + q.points;
      end if;

    elsif q.part = 'short_answer' then
      if v_ans is not null and jsonb_typeof(v_ans) = 'string' and sa_equal(v_ans #>> '{}', q.correct_answer) then
        v_obj := v_obj + q.points;
      end if;

    elsif q.part = 'true_false' then
      select count(*) into v_total_subs from jsonb_array_elements(coalesce(q.options, '[]'::jsonb));
      if v_ans is not null and jsonb_typeof(v_ans) = 'object' then
        select count(*) into v_correct_count
          from jsonb_array_elements(coalesce(q.options, '[]'::jsonb)) opt
          where (v_ans ->> (opt->>'key')) in ('true', 'false')
            and (v_ans ->> (opt->>'key'))::boolean = coalesce((opt->>'correct')::boolean, false);
      else
        v_correct_count := 0;
      end if;

      if v_exam.scoring_method = 'equal_split' then
        v_ratio := v_correct_count::numeric / greatest(v_total_subs, 1);
      else
        v_ratio := case least(v_correct_count, 4)
          when 0 then 0 when 1 then 0.1 when 2 then 0.25 when 3 then 0.5 else 1.0
        end;
      end if;
      v_obj := v_obj + q.points * v_ratio;
    end if;
  end loop;

  v_obj := round(v_obj, 2);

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

  -- Phần IV: mỗi câu tự luận có 1 dòng; câu không nộp ảnh -> 0 điểm ngay.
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

-- Thông tin lượt làm bài của học sinh (thêm hạn giờ do máy chủ tính + giờ máy chủ
-- để trình duyệt đếm ngược chính xác, không phụ thuộc đồng hồ điện thoại).
drop function if exists get_my_attempt(uuid, uuid);
create or replace function get_my_attempt(p_exam_id uuid, p_student_id uuid)
returns table (
  status text, answers jsonb, score numeric, submitted_at timestamptz,
  started_at timestamptz, objective_locked_at timestamptz,
  objective_score numeric, essay_score numeric,
  main_deadline timestamptz, final_deadline timestamptz, server_now timestamptz,
  has_essay boolean, grace_minutes int
) language sql security definer as $$
  select a.status, a.answers, a.score, a.submitted_at,
         a.started_at, a.objective_locked_at,
         a.objective_score, a.essay_score,
         attempt_main_deadline(a.started_at, e.duration_minutes, e.close_at),
         attempt_main_deadline(a.started_at, e.duration_minutes, e.close_at)
           + case when x.has_essay then make_interval(mins => e.essay_grace_minutes) else interval '0' end,
         now(),
         x.has_essay, e.essay_grace_minutes
  from attempts a
  join exams e on e.id = a.exam_id
  cross join lateral (
    select exists (select 1 from questions q where q.exam_id = e.id and q.part = 'essay') as has_essay
  ) x
  where a.exam_id = p_exam_id and a.student_id = p_student_id;
$$;

-- ============================================================
-- 7) (CHỈ KHI ĐÃ BẬT pg_cron "mark-missed-attempts" theo README mục 1.4)
-- ============================================================
-- Lịch cũ đánh dấu "missed" ngay khi qua giờ đóng cổng — sẽ cắt ngang học sinh đang
-- trong 10 phút tải ảnh Phần IV, và cả học sinh đang làm bù. Nếu cô ĐÃ bật lịch này,
-- bỏ dấu "--" ở 2 lệnh dưới rồi chạy riêng để thay bằng lịch mới (tính theo giờ bắt
-- đầu thực tế của từng học sinh + thời gian cộng thêm + 5 phút dự phòng):
--
-- select cron.unschedule('mark-missed-attempts');
-- select cron.schedule('mark-missed-attempts', '*/15 * * * *', $cron$
--   update attempts a set status = 'missed'
--   from exams e
--   where a.exam_id = e.id and a.status = 'in_progress'
--     and now() > attempt_main_deadline(a.started_at, e.duration_minutes, e.close_at)
--                 + make_interval(mins => e.essay_grace_minutes + 5);
--
--   insert into attempts (exam_id, student_id, status)
--   select e.id, s.id, 'missed'
--   from exams e
--   join students s on s.class_id = e.class_id
--   where now() > e.close_at
--     and not exists (select 1 from attempts a where a.exam_id = e.id and a.student_id = s.id);
-- $cron$);
