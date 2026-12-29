CREATE TABLE assistant_limits (
  id TEXT PRIMARY KEY CHECK (id = 'clinic'),
  text_daily INTEGER CHECK (text_daily >= 0),
  voice_daily INTEGER CHECK (voice_daily >= 0),
  daily_cents INTEGER CHECK (daily_cents >= 0),
  monthly_cents INTEGER CHECK (monthly_cents >= 0)
);
CREATE TABLE assistant_days (
  day DATE PRIMARY KEY,
  texts INTEGER NOT NULL DEFAULT 0,
  recordings INTEGER NOT NULL DEFAULT 0,
  input_tokens BIGINT NOT NULL DEFAULT 0,
  output_tokens BIGINT NOT NULL DEFAULT 0,
  audio_ms BIGINT NOT NULL DEFAULT 0,
  held_micros BIGINT NOT NULL DEFAULT 0 CHECK (held_micros >= 0)
);
