-- Posts mirrored from the bsocial overlay have no Supabase user, only the address that
-- signed them on chain. Storing that address keeps authorship recoverable so a post can be
-- re-attributed later if the address owner signs up, and lets feeds show an identity
-- instead of "Anon".
alter table public.posts
  add column if not exists author_address text;

create index if not exists posts_author_address_idx
  on public.posts (author_address);

-- Optional follow-up, applied by hand because it needs the current function body:
-- add `'author_address', p.author_address,` to the json_build_object in get_active_locks
-- so the TOP feed can show the signing address for posts with no matching profile. Until
-- then those posts still rank correctly in TOP, they just render as "Anon".
