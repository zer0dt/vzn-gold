-- Canonical public identity for BAP-aligned profiles.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS bap_id text;

CREATE UNIQUE INDEX IF NOT EXISTS profiles_bap_id_uidx
  ON public.profiles (bap_id)
  WHERE bap_id IS NOT NULL AND length(trim(bap_id)) > 0;
