-- BSocial MAP.app for mirrored posts (twetch, treechat, …). Used for app-branded avatars
-- when the author has no Supabase profile.
alter table public.posts
  add column if not exists app text;

create index if not exists posts_app_idx
  on public.posts (app);
