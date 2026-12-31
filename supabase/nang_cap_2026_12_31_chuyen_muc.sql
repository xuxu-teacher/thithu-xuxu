-- ============================================================
-- CHUYÊN MỤC ĐỀ THI (31/12/2026): Ôn GK1, CK1, GK2, CK2, Ôn tập chương, Luyện đề TNTHPT
-- ============================================================
-- Cách chạy: Supabase -> SQL Editor -> New query -> dán TOÀN BỘ file này -> Run.
-- Chạy SAU CÙNG (sau nang_cap_2026_12_29.sql). Chạy lại nhiều lần vẫn an toàn.
-- KHÔNG xóa/sửa đề, câu hỏi, bài làm, điểm. Đề cũ để trống chuyên mục, web tự nhận theo tên đề.
-- Lỗi giữa chừng thì tự hoàn tác toàn bộ.
-- Nếu sau này chạy lại một file SQL cũ thì PHẢI chạy lại file này ngay sau đó.
-- ============================================================
begin;

do $$
begin
  if to_regprocedure('public.exam_solutions_open(uuid)') is null
     or to_regprocedure('public.student_home(uuid)') is null
     or to_regclass('public.practice_exams') is null then
    raise exception 'Hãy chạy supabase/nang_cap_2026_12_29.sql và supabase/schema_practice_exams.sql trước, rồi chạy lại file này.';
  end if;
end $$;

-- ---------- 1) CỘT ----------
alter table exams add column if not exists category text;
alter table exams add column if not exists chapter_label text;
alter table exams drop constraint if exists exams_category_check;
alter table exams add constraint exams_category_check
  check (category in ('on_gk1', 'on_ck1', 'on_gk2', 'on_ck2', 'on_chuong', 'tnthpt'));

alter table practice_exams add column if not exists category text;
alter table practice_exams add column if not exists chapter_label text;
alter table practice_exams drop constraint if exists practice_exams_category_check;
alter table practice_exams add constraint practice_exams_category_check
  check (category in ('on_gk1', 'on_ck1', 'on_gk2', 'on_ck2', 'on_chuong', 'tnthpt'));

create index if not exists idx_exams_class_category on exams(class_id, category);

-- ---------- 2) TRANG CHỦ HỌC SINH: giống bản 29/12, chỉ thêm 'category' ----------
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
           'exam_id', e.id, 'title', e.title, 'category', e.category, 'wave_number', e.wave_number,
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

-- ---------- 3) DANH SÁCH ĐỀ THI THỬ: thêm category ----------
drop function if exists list_practice_exams(uuid);
create function list_practice_exams(p_class_id uuid)
returns table (id uuid, title text, duration_minutes int, question_count bigint, created_at timestamptz, category text)
language sql security definer set search_path = public as $$
  select pe.id, pe.title, pe.duration_minutes, count(pq.id), pe.created_at, pe.category
  from practice_exams pe
  left join practice_questions pq on pq.practice_exam_id = pe.id
  where pe.class_id = p_class_id
  group by pe.id
  order by pe.created_at desc;
$$;
grant execute on function list_practice_exams(uuid) to anon, authenticated;

commit;
notify pgrst, 'reload schema';

-- ---------- TỰ KIỂM TRA: mọi dòng phải là OK ----------
select case when exists (select 1 from information_schema.columns
         where table_schema = 'public' and table_name = t and column_name = c) then 'OK' else 'THIẾU' end as ket_qua,
       t || '.' || c as ten
  from unnest(array['exams', 'practice_exams']) t, unnest(array['category', 'chapter_label']) c
 order by 1 desc, 2;
