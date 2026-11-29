import fs from "node:fs";
import path from "node:path";
import { SCHEMA_SQL, VIEWS_SQL, SEED_TABLES } from "./schema";
import { DEFAULT_THRESHOLDS, DEFAULT_SCENARIO, SEED_TASKS } from "./defaults";
import { buildIndex, type Dataset, type Index } from "./engine";

type Row = Record<string, any>;
export type Q = (text: string, params?: any[]) => Promise<Row[]>;
type Driver = { query: Q; exec: (sql: string) => Promise<void>; tx: <T>(fn: (q: Q) => Promise<T>) => Promise<T> };

let driverP: Promise<Driver> | null = null;

async function makeDriver(): Promise<Driver> {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (url) {
    const postgres = (await import("postgres")).default;
    const sql = postgres(url, { max: 3, prepare: false, idle_timeout: 20, ssl: url.includes("localhost") ? false : "require", onnotice: () => {},
      // COUNT/SUM return bigint (OID 20); parse to JS numbers (all counts here are far below 2^53)
      types: { bigint: { to: 20, from: [20], serialize: (x: any) => String(x), parse: (x: string) => Number(x) } } as any });
    const query: Q = async (text, params = []) => (await sql.unsafe(text, params as any[])) as unknown as Row[];
    return {
      query,
      exec: async (s) => { await sql.unsafe(s); },
      tx: async (fn) => (await sql.begin(async (t: any) => fn(async (text, params = []) => (await t.unsafe(text, params)) as Row[]))) as any,
    };
  }
  // Local / test fallback: embedded Postgres (WASM). Data persists in ./.pglite unless PGLITE_MEMORY=1.
  const { PGlite } = await import("@electric-sql/pglite");
  const db = process.env.PGLITE_MEMORY === "1" ? new PGlite() : new PGlite(path.join(process.cwd(), ".pglite"));
  await db.waitReady;
  const query: Q = async (text, params = []) => (await db.query(text, params)).rows as Row[];
  return {
    query,
    exec: async (s) => { await db.exec(s); },
    tx: async (fn) => db.transaction(async (t) => fn(async (text, params = []) => (await t.query(text, params)).rows as Row[])),
  };
}

export async function driver(): Promise<Driver> {
  if (!driverP) driverP = makeDriver().then(async (d) => { await ensureReady(d); return d; }).catch((e) => { driverP = null; throw e; });
  return driverP;
}
export async function q(text: string, params?: any[]) { return (await driver()).query(text, params); }

function seedFile(name: string): Row[] {
  const p = path.join(process.cwd(), "data", "seed", `${name}.json`);
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

async function insertJson(qq: Q, table: string, rows: Row[]) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]);
  const colList = cols.map((c) => `"${c}"`).join(",");
  for (let i = 0; i < rows.length; i += 1500) {
    const chunk = JSON.stringify(rows.slice(i, i + 1500));
    await qq(`INSERT INTO ${table} (${colList}) SELECT ${colList} FROM json_populate_recordset(NULL::${table}, $1::text::json)`, [chunk]);
  }
}

async function seedOriginal(qq: Q) {
  for (const t of [...SEED_TABLES].reverse()) await qq(`DELETE FROM ${t}`);
  for (const t of SEED_TABLES) await insertJson(qq, t, seedFile(t));
}

async function seedApp(qq: Q) {
  await qq(`DELETE FROM thresholds`);
  await insertJson(qq, "thresholds", DEFAULT_THRESHOLDS as unknown as Row[]);
  await qq(`DELETE FROM plan_scenario`);
  await qq(`INSERT INTO plan_scenario (id, payload) VALUES ('default', $1::text::jsonb)`, [JSON.stringify(DEFAULT_SCENARIO)]);
  await qq(`DELETE FROM tasks`);
  await insertJson(qq, "tasks", SEED_TASKS as unknown as Row[]);
}

async function ensureReady(d: Driver) {
  await d.exec(SCHEMA_SQL);
  await d.exec(VIEWS_SQL);
  const seeded = await d.query(`SELECT value FROM app_meta WHERE key = 'seeded'`);
  if (seeded.length) return;
  await d.tx(async (qq) => {
    await qq(`SELECT pg_advisory_xact_lock(424242)`);
    const again = await qq(`SELECT value FROM app_meta WHERE key = 'seeded'`);
    if (again.length) return;
    await seedOriginal(qq);
    await seedApp(qq);
    await qq(`INSERT INTO app_meta (key, value) VALUES ('seeded', now()::text), ('data_version', '1') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  });
}

/** Restore the original CampusFest 2025 tables (and optionally tasks/thresholds/plan). */
export async function resetData(scope: "data" | "all") {
  const d = await driver();
  await d.tx(async (qq) => {
    await seedOriginal(qq);
    if (scope === "all") await seedApp(qq);
    await qq(`INSERT INTO audit_log (actor, action, entity, detail) VALUES ('user', 'reset', $1, '{}'::jsonb)`, [scope]);
    await bumpVersion(qq);
  });
}

export async function bumpVersion(qq: Q) {
  await qq(`INSERT INTO app_meta (key, value) VALUES ('data_version', '1') ON CONFLICT (key) DO UPDATE SET value = (COALESCE(NULLIF(app_meta.value,''),'0')::int + 1)::text`);
}

/** Run a write inside a transaction, log it, and bump the data version so every view recomputes. */
export async function write<T>(actor: string, action: string, entity: string, entityId: string | null, detail: object, fn: (qq: Q) => Promise<T>): Promise<T> {
  const d = await driver();
  return d.tx(async (qq) => {
    const r = await fn(qq);
    await qq(`INSERT INTO audit_log (actor, action, entity, entity_id, detail) VALUES ($1, $2, $3, $4, $5::text::jsonb)`, [actor, action, entity, entityId, JSON.stringify(detail)]);
    await bumpVersion(qq);
    return r;
  });
}

// ---------- Dataset loading (cached per data version) ----------
const ms = (col: string) => `(extract(epoch from ${col}) * 1000)::float8`;
let cache: { version: string; ix: Index } | null = null;

export async function dataVersion() {
  const r = await q(`SELECT value FROM app_meta WHERE key = 'data_version'`);
  return r[0]?.value ?? "0";
}

export async function loadIndex(): Promise<Index> {
  const version = await dataVersion();
  if (cache && cache.version === version) return cache.ix;
  const d = await driver();
  const [ev, tg, cp, sp, pp, it, rg, hs, ck, counts] = await Promise.all([
    d.query(`SELECT event_name, history_start::text AS hs, history_end::text AS he, ${ms("event_starts_at")} AS s, ${ms("event_ends_at")} AS e FROM event LIMIT 1`),
    d.query(`SELECT row_id, ${ms("effective_at")} AS t, identified_external_people_goal AS ig, registration_goal AS rg, unique_external_visitors_goal AS vg, marketing_budget_inr AS b, target_version AS v FROM targets`),
    d.query(`SELECT campaign_id, campaign_name, channel, owner_name, owner_id, status, target_audience, objective, ${ms("planned_start_at")} AS ps, ${ms("planned_end_at")} AS pe FROM campaigns ORDER BY campaign_id`),
    d.query(`SELECT activity_id, activity_date::text AS d, campaign_id, impressions, clicks, reported_reach, landing_page_sessions, registration_starts, marketing_spend_inr, origin FROM v_daily_marketing`),
    d.query(`SELECT person_id, person_type, ${ms("first_seen_at")} AS t, first_touch_source, first_campaign_id, owner_id FROM people`),
    d.query(`SELECT interaction_id, person_id, campaign_id, ${ms("occurred_at")} AS t, event_type FROM v_interactions`),
    d.query(`SELECT registration_id, person_id, campaign_id, owner_id, ${ms("registered_at")} AS t FROM v_registrations`),
    d.query(`SELECT history_id, registration_id, person_id, campaign_id, ${ms("effective_at")} AS t, status, row_id FROM v_registration_history`),
    d.query(`SELECT event_id, person_id, registration_id, campaign_id, ${ms("occurred_at")} AS t, result, verification, source FROM v_checkins`),
    d.query(`SELECT 'daily_marketing' AS t, count(*)::int AS rows, count(DISTINCT activity_id)::int AS uniq FROM daily_marketing
             UNION ALL SELECT 'interactions', count(*)::int, count(DISTINCT interaction_id)::int FROM interactions
             UNION ALL SELECT 'registration_history', count(*)::int, count(DISTINCT history_id)::int FROM registration_history
             UNION ALL SELECT 'checkins', count(*)::int, count(DISTINCT event_id)::int FROM checkins
             UNION ALL SELECT 'registrations', count(*)::int, count(DISTINCT registration_id)::int FROM registrations
             UNION ALL SELECT 'people', count(*)::int, count(DISTINCT person_id)::int FROM people`),
  ]);
  const e = ev[0];
  const ds: Dataset = {
    event: { name: e.event_name, starts: e.s, ends: e.e, history_start: e.hs, history_end: e.he },
    targets: tg.map((t) => ({ row_id: t.row_id, effective: t.t, identified_goal: t.ig, registration_goal: t.rg, visitors_goal: t.vg, budget: t.b, version: t.v })),
    campaigns: cp.map((c) => ({ campaign_id: c.campaign_id, campaign_name: c.campaign_name, channel: c.channel, owner_name: c.owner_name, owner_id: c.owner_id, status: c.status, target_audience: c.target_audience, objective: c.objective, planned_start_at: c.ps, planned_end_at: c.pe })),
    spend: sp.map((s) => ({ activity_id: s.activity_id, date: s.d, t: Date.parse(`${s.d}T23:59:59.999+05:30`), campaign_id: s.campaign_id, impressions: s.impressions ?? 0, clicks: s.clicks ?? 0, reach: s.reported_reach ?? 0, sessions: s.landing_page_sessions ?? 0, reg_starts: s.registration_starts ?? 0, spend: s.marketing_spend_inr ?? 0, origin: s.origin })),
    people: pp.map((p) => ({ person_id: p.person_id, type: p.person_type, first_seen: p.t, touch: p.first_touch_source, campaign_id: p.first_campaign_id, owner_id: p.owner_id })),
    interactions: it.map((i) => ({ interaction_id: i.interaction_id, person_id: i.person_id, campaign_id: i.campaign_id, t: i.t, type: i.event_type })),
    registrations: rg.map((r) => ({ registration_id: r.registration_id, person_id: r.person_id, campaign_id: r.campaign_id, owner_id: r.owner_id, t: r.t })),
    history: hs.map((h) => ({ history_id: h.history_id, registration_id: h.registration_id, person_id: h.person_id, campaign_id: h.campaign_id, t: h.t, status: h.status, seq: h.row_id })),
    checkins: ck.map((c) => ({ event_id: c.event_id, person_id: c.person_id, registration_id: c.registration_id, campaign_id: c.campaign_id, t: c.t, result: c.result, verification: c.verification, source: c.source })),
    raw_counts: Object.fromEntries(counts.map((c) => [c.t, { rows: c.rows, unique: c.uniq }])),
  };
  const ix = buildIndex(ds);
  cache = { version, ix };
  return ix;
}

export async function loadThresholds() {
  const rows = await q(`SELECT * FROM thresholds ORDER BY scope DESC, id`);
  return rows.map((r) => ({ ...r, green: Number(r.green), red: Number(r.red) })) as any[];
}
export async function loadScenario() {
  const r = await q(`SELECT payload FROM plan_scenario WHERE id = 'default'`);
  const p = r[0]?.payload;
  const v = (typeof p === "string" ? JSON.parse(p) : p) ?? {};
  return { ...DEFAULT_SCENARIO, ...v, ops: { ...DEFAULT_SCENARIO.ops, ...(v.ops || {}) } };
}
