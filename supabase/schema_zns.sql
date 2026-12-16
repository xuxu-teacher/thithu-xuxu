-- ============================================================
-- ZALO OA / ZNS — lưu token để máy chủ tự làm mới (nhắc học phí tự động)
-- ============================================================
-- Chạy trong Supabase SQL Editor. An toàn chạy lại nhiều lần.
-- Bảng bật RLS và KHÔNG có policy nào -> trình duyệt không đọc được;
-- chỉ máy chủ Vercel (service_role) truy cập.
-- ============================================================

create table if not exists zalo_oa_tokens (
  id int primary key default 1 check (id = 1),
  access_token text not null,
  refresh_token text not null,
  expires_at timestamptz not null default now()
);

alter table zalo_oa_tokens enable row level security;

-- Nạp token ban đầu (chỉ làm 1 lần) — thay 2 giá trị rồi chạy:
-- insert into zalo_oa_tokens (id, access_token, refresh_token, expires_at)
-- values (1, 'DÁN_ACCESS_TOKEN', 'DÁN_REFRESH_TOKEN', now())
-- on conflict (id) do update
--   set access_token = excluded.access_token,
--       refresh_token = excluded.refresh_token,
--       expires_at = excluded.expires_at;
