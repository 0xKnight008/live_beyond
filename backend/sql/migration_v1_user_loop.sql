-- V1 user loop: passwordless sessions, character selection, free-first-episode and Stripe customers.
-- Idempotent; contains no portrait bytes or biometric descriptors.

ALTER TABLE users ADD COLUMN IF NOT EXISTS locale text NOT NULL DEFAULT 'en-US';
ALTER TABLE email_verifications ALTER COLUMN token TYPE text;

-- Source character ids are stable text slugs (for example laura-hawkins), not UUIDs.
-- Existing UUID values are preserved as text when upgrading an older database.
ALTER TABLE portrait_consents DROP CONSTRAINT IF EXISTS portrait_consents_character_id_fkey;
ALTER TABLE portrait_consents ALTER COLUMN character_id TYPE text USING character_id::text;
CREATE INDEX IF NOT EXISTS idx_consents_user_character ON portrait_consents(user_id, character_id);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expiry ON auth_sessions(expires_at);

CREATE TABLE IF NOT EXISTS user_character_selections (
  user_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  script_id text NOT NULL,
  character_id text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, script_id)
);

CREATE TABLE IF NOT EXISTS user_free_episodes (
  user_id uuid PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  job_id uuid NOT NULL UNIQUE REFERENCES production_jobs(job_id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS billing_customers (
  user_id uuid PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  customer_id text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE production_jobs
  ADD COLUMN IF NOT EXISTS scene_goal text,
  ADD COLUMN IF NOT EXISTS available_characters jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS character_id text;

CREATE INDEX IF NOT EXISTS idx_jobs_character ON production_jobs(character_id);
