-- ============================================================
-- CHẤM PHIẾU TRẢ LỜI GIẤY BẰNG ẢNH CHỤP / SCAN / CAMERA
-- Chạy file này trong Supabase SQL Editor (sau schema.sql). Chạy lại nhiều lần vẫn an toàn.
-- ============================================================

-- Một "đợt chấm" = một đề giấy (có thể nhiều mã đề) cho một lớp
create table if not exists paper_batches (
  id uuid primary key default uuid_generate_v4(),
  teacher_id uuid not null default auth.uid() references teachers(id) on delete cascade,
  class_id uuid references classes(id) on delete set null,   -- lớp để AI khớp họ tên (có thể để trống)
  title text not null,
  config jsonb not null,          -- { n1, n2, n3, p1, p2, p3, tfMethod, sheet: 'school'|'class', identity: 'phach'|'name', paper: 'A4'|'A5' }
  created_at timestamptz default now()
);

-- Đáp án theo từng mã đề
create table if not exists paper_keys (
  id uuid primary key default uuid_generate_v4(),
  batch_id uuid not null references paper_batches(id) on delete cascade,
  teacher_id uuid not null default auth.uid() references teachers(id) on delete cascade,
  ma_de text not null,
  answers jsonb not null,         -- { p1: ['A',...], p2: [[true,false,..],...], p3: ['-1',...] }
  created_at timestamptz default now(),
  unique (batch_id, ma_de)
);

-- Phiếu bài làm đã chấm
create table if not exists paper_sheets (
  id uuid primary key default uuid_generate_v4(),
  batch_id uuid not null references paper_batches(id) on delete cascade,
  teacher_id uuid not null default auth.uid() references teachers(id) on delete cascade,
  student_id uuid references students(id) on delete set null,
  student_name text not null,     -- họ tên (theo danh sách lớp nếu đã khớp, nếu không thì tên AI đọc)
  name_read text,                 -- họ tên AI đọc được trên phiếu
  class_label text,
  ma_de text not null,
  answers jsonb not null,
  score numeric not null,
  part_scores jsonb not null,     -- { p1, p2, p3, total, max }
  edited_cells jsonb not null default '[]'::jsonb, -- các ô giáo viên đã sửa so với AI đọc
  ai_model text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Phiếu tô ô (cập nhật 11/2026): bài cắt phách nhận diện bằng Mã phách + Số phách; phiếu lớp có STT
alter table paper_sheets add column if not exists ma_phach text;
alter table paper_sheets add column if not exists so_phach text;
alter table paper_sheets add column if not exists stt text;
create index if not exists idx_paper_sheets_phach on paper_sheets(batch_id, ma_phach, so_phach);

create index if not exists idx_paper_batches_teacher on paper_batches(teacher_id, created_at desc);
create index if not exists idx_paper_keys_batch on paper_keys(batch_id);
create index if not exists idx_paper_sheets_batch on paper_sheets(batch_id);
-- Mỗi học sinh chỉ có 1 phiếu trong một đợt chấm
create unique index if not exists uq_paper_sheets_student on paper_sheets(batch_id, student_id) where student_id is not null;

alter table paper_batches enable row level security;
alter table paper_keys enable row level security;
alter table paper_sheets enable row level security;

drop policy if exists teacher_own_paper_batches on paper_batches;
create policy teacher_own_paper_batches on paper_batches for all
  using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);

drop policy if exists teacher_own_paper_keys on paper_keys;
create policy teacher_own_paper_keys on paper_keys for all
  using (auth.uid() = teacher_id)
  with check (auth.uid() = teacher_id and exists (select 1 from paper_batches b where b.id = batch_id and b.teacher_id = auth.uid()));

drop policy if exists teacher_own_paper_sheets on paper_sheets;
create policy teacher_own_paper_sheets on paper_sheets for all
  using (auth.uid() = teacher_id)
  with check (auth.uid() = teacher_id and exists (select 1 from paper_batches b where b.id = batch_id and b.teacher_id = auth.uid()));
