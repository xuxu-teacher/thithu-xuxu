-- KIỂM TRA CƠ SỞ DỮ LIỆU ĐÃ ĐỦ CHO WEB CHƯA — chỉ ĐỌC, không thay đổi gì.
-- Chạy trong Supabase SQL Editor mỗi khi cập nhật web. Dòng nào "THIẾU" thì chạy file SQL ghi bên cạnh.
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
  ('cột','exams.content_version','schema_performance.sql'),
  ('cột','exams.category','nang_cap_2026_12_31_chuyen_muc.sql'), ('cột','practice_exams.category','nang_cap_2026_12_31_chuyen_muc.sql')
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
