// Database schema.
// Original CampusFest 2025 tables keep their source columns AND their duplicate import-retry rows
// (the brief asks us to keep the original data available). Clean, de-duplicated views sit on top.
// An `origin` column marks rows added/edited in the app ('original' | 'app').

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS app_meta (key text PRIMARY KEY, value text NOT NULL);

CREATE TABLE IF NOT EXISTS event (
  event_name text, history_start date, history_end date,
  event_starts_at timestamptz, event_ends_at timestamptz,
  timezone text, currency text, fictional boolean
);

CREATE TABLE IF NOT EXISTS targets (
  row_id serial PRIMARY KEY,
  effective_at timestamptz NOT NULL,
  identified_external_people_goal int, registration_goal int,
  unique_external_visitors_goal int, marketing_budget_inr int,
  target_version text, origin text NOT NULL DEFAULT 'original'
);

CREATE TABLE IF NOT EXISTS campaigns (
  campaign_id text PRIMARY KEY,
  campaign_name text, channel text, target_audience text, objective text,
  owner_name text, created_at timestamptz, planned_start_at timestamptz, planned_end_at timestamptz,
  owner_id text,
  status text NOT NULL DEFAULT 'active',
  notes text,
  origin text NOT NULL DEFAULT 'original'
);

CREATE TABLE IF NOT EXISTS daily_marketing (
  row_id serial PRIMARY KEY,
  campaign_name text, owner_name text, activity_date date,
  impressions int, clicks int, reported_reach int, landing_page_sessions int,
  registration_starts int, marketing_spend_inr int, platform text,
  activity_id text NOT NULL, campaign_id text, owner_id text,
  origin text NOT NULL DEFAULT 'original'
);
CREATE INDEX IF NOT EXISTS daily_marketing_aid ON daily_marketing(activity_id);

CREATE TABLE IF NOT EXISTS people (
  person_name text, person_type text, first_seen_at timestamptz, first_touch_source text,
  first_campaign_name text, owner_name text, person_id text PRIMARY KEY,
  first_campaign_id text, owner_id text, origin text NOT NULL DEFAULT 'original'
);

CREATE TABLE IF NOT EXISTS interactions (
  row_id serial PRIMARY KEY,
  person_name text, campaign_name text, owner_name text, occurred_at timestamptz,
  event_type text, detail text, interaction_id text NOT NULL, person_id text,
  campaign_id text, owner_id text, origin text NOT NULL DEFAULT 'original'
);
CREATE INDEX IF NOT EXISTS interactions_iid ON interactions(interaction_id);

CREATE TABLE IF NOT EXISTS registrations (
  row_id serial PRIMARY KEY,
  person_name text, campaign_name text, owner_name text, registered_at timestamptz,
  registration_id text NOT NULL, person_id text, campaign_id text, owner_id text,
  origin text NOT NULL DEFAULT 'original'
);

CREATE TABLE IF NOT EXISTS registration_history (
  row_id serial PRIMARY KEY,
  person_name text, campaign_name text, owner_name text, effective_at timestamptz,
  status text, history_id text NOT NULL, registration_id text, person_id text,
  campaign_id text, owner_id text, origin text NOT NULL DEFAULT 'original'
);
CREATE INDEX IF NOT EXISTS registration_history_hid ON registration_history(history_id);

CREATE TABLE IF NOT EXISTS checkins (
  row_id serial PRIMARY KEY,
  person_name text, campaign_name text, owner_name text, occurred_at timestamptz,
  result text, verification text, source text, event_id text NOT NULL,
  person_id text, registration_id text, campaign_id text, owner_id text,
  origin text NOT NULL DEFAULT 'original'
);
CREATE INDEX IF NOT EXISTS checkins_eid ON checkins(event_id);

-- ---------- App tables ----------
CREATE TABLE IF NOT EXISTS tasks (
  id serial PRIMARY KEY,
  title text NOT NULL,
  description text,
  owner_name text,
  due_date date,
  status text NOT NULL DEFAULT 'todo',
  priority text NOT NULL DEFAULT 'medium',
  campaign_id text,
  bet text,
  metric text,
  created_by text NOT NULL DEFAULT 'user',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS thresholds (
  id text PRIMARY KEY,
  label text NOT NULL,
  metric text NOT NULL,
  scope text NOT NULL,
  direction text NOT NULL,
  green numeric NOT NULL,
  red numeric NOT NULL,
  min_sample int NOT NULL DEFAULT 0,
  unit text NOT NULL,
  bet text,
  measurable_in_2025 boolean NOT NULL DEFAULT true,
  action_scale text, action_change text, action_stop text,
  rationale text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS plan_scenario (
  id text PRIMARY KEY,
  payload jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id serial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor text NOT NULL,
  action text NOT NULL,
  entity text NOT NULL,
  entity_id text,
  detail jsonb
);
`;

// Clean views: de-duplicate exact import-retry copies by stable ID; analytics read only from these.
export const VIEWS_SQL = `
CREATE OR REPLACE VIEW v_daily_marketing AS
  SELECT DISTINCT ON (activity_id) * FROM daily_marketing ORDER BY activity_id, row_id;
CREATE OR REPLACE VIEW v_interactions AS
  SELECT DISTINCT ON (interaction_id) * FROM interactions ORDER BY interaction_id, row_id;
CREATE OR REPLACE VIEW v_registrations AS
  SELECT DISTINCT ON (registration_id) * FROM registrations ORDER BY registration_id, row_id;
CREATE OR REPLACE VIEW v_registration_history AS
  SELECT DISTINCT ON (history_id) * FROM registration_history ORDER BY history_id, row_id;
CREATE OR REPLACE VIEW v_checkins AS
  SELECT DISTINCT ON (event_id) * FROM checkins ORDER BY event_id, row_id;
CREATE OR REPLACE VIEW v_verified_admissions AS
  SELECT c.* FROM v_checkins c JOIN people p ON p.person_id = c.person_id
  WHERE c.result = 'admitted' AND c.verification = 'verified' AND p.person_type = 'external';

-- Copilot-safe views: de-duplicated AND external people only. run_readonly_sql may read only these (+ campaigns, targets, event).
CREATE OR REPLACE VIEW v_people_external AS
  SELECT * FROM people WHERE person_type = 'external';
CREATE OR REPLACE VIEW v_visits_external AS
  SELECT c.event_id, c.person_id, c.registration_id, c.campaign_id, c.occurred_at,
         to_char((c.occurred_at AT TIME ZONE 'UTC') + interval '5 hours 30 minutes', 'YYYY-MM-DD') AS visit_day_ist, c.source,
         NOT EXISTS (SELECT 1 FROM v_registrations r WHERE r.person_id = c.person_id) AS is_walk_in
  FROM v_checkins c JOIN people p ON p.person_id = c.person_id
  WHERE c.result = 'admitted' AND c.verification = 'verified' AND p.person_type = 'external';
CREATE OR REPLACE VIEW v_registrations_external AS
  SELECT r.registration_id, r.person_id, r.campaign_id, r.owner_id, r.registered_at
  FROM v_registrations r JOIN people p ON p.person_id = r.person_id WHERE p.person_type = 'external';
CREATE OR REPLACE VIEW v_registration_history_external AS
  SELECT h.history_id, h.registration_id, h.person_id, h.campaign_id, h.status, h.effective_at, h.row_id
  FROM v_registration_history h JOIN people p ON p.person_id = h.person_id WHERE p.person_type = 'external';
CREATE OR REPLACE VIEW v_interactions_external AS
  SELECT i.interaction_id, i.person_id, i.campaign_id, i.occurred_at, i.event_type, i.detail
  FROM v_interactions i JOIN people p ON p.person_id = i.person_id WHERE p.person_type = 'external';
CREATE OR REPLACE VIEW v_marketing_dedup AS
  SELECT activity_id, activity_date, campaign_id, impressions, clicks, reported_reach, landing_page_sessions, registration_starts, marketing_spend_inr
  FROM v_daily_marketing;

CREATE OR REPLACE FUNCTION registration_status_external_as_of(ts timestamptz)
RETURNS TABLE (registration_id text, person_id text, campaign_id text, status text, effective_at timestamptz)
LANGUAGE sql STABLE AS $$
  SELECT DISTINCT ON (h.registration_id) h.registration_id, h.person_id, h.campaign_id, h.status, h.effective_at
  FROM v_registration_history_external h
  WHERE h.effective_at <= ts
  ORDER BY h.registration_id, h.effective_at DESC, h.row_id DESC
$$;

-- Latest full-state registration status on or before a timestamp (point-in-time; no future leakage).
CREATE OR REPLACE FUNCTION registration_status_as_of(ts timestamptz)
RETURNS TABLE (registration_id text, person_id text, campaign_id text, status text, effective_at timestamptz)
LANGUAGE sql STABLE AS $$
  SELECT DISTINCT ON (h.registration_id) h.registration_id, h.person_id, h.campaign_id, h.status, h.effective_at
  FROM v_registration_history h
  WHERE h.effective_at <= ts
  ORDER BY h.registration_id, h.effective_at DESC, h.row_id DESC
$$;
`;

export const SEED_TABLES = [
  "event", "targets", "campaigns", "daily_marketing", "people",
  "interactions", "registrations", "registration_history", "checkins",
] as const;
