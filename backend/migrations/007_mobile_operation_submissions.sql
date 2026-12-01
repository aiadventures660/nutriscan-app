begin;

create table if not exists public.mobile_operation_submissions (
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  submission_id uuid not null,
  kind text not null check (kind in ('feedback', 'ai-reports', 'tickets')),
  title text not null check (char_length(title) between 1 and 180),
  details text not null check (char_length(details) between 1 and 4000),
  category text not null check (char_length(category) between 1 and 160),
  content_id text check (content_id is null or char_length(content_id) between 1 and 160),
  created_at timestamptz not null default now(),
  primary key (reporter_id, submission_id),
  check (kind <> 'ai-reports' or content_id is not null)
);

alter table public.mobile_operation_submissions enable row level security;
revoke all on public.mobile_operation_submissions from public, anon, authenticated;
grant insert, select on public.mobile_operation_submissions to service_role;

commit;
