-- Remove legacy BIP38 / wallet-passkey profile columns (BRC-100 only).
ALTER TABLE profiles
  DROP COLUMN IF EXISTS owner_key_bip38,
  DROP COLUMN IF EXISTS payment_key_bip38,
  DROP COLUMN IF EXISTS passkey_credential_id;
