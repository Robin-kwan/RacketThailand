alter table public.court_photos add column if not exists thumbnail_url text;
alter table public.group_photos add column if not exists thumbnail_url text;
