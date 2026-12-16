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
