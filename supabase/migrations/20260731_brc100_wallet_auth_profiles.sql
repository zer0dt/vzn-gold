-- Profiles are no longer tied to Supabase Auth users.
-- App auth is BRC-100 wallet session; profiles keyed by owner_address.

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_user_id_fkey;

ALTER TABLE public.profiles
  ALTER COLUMN user_id SET DEFAULT gen_random_uuid();

CREATE UNIQUE INDEX IF NOT EXISTS profiles_owner_address_uidx
  ON public.profiles (owner_address)
  WHERE owner_address IS NOT NULL AND length(trim(owner_address)) > 0;

-- Wallet-authenticated writes use the service role (app verifies session).
DROP POLICY IF EXISTS "Enable insert for authenticated users only" ON public.profiles;
DROP POLICY IF EXISTS "Enable update for users based on user_id" ON public.profiles;

DROP POLICY IF EXISTS "Allow authenticated users to insert posts" ON public.posts;
