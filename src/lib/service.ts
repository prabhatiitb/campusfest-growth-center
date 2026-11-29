import { q, write, loadIndex, loadThresholds, loadScenario, driver } from "./db";
import { snapshot, projection, evaluate, series, planModel, type PlanScenario, dayOf } from "./engine";

export const HISTORY_END = "2025-04-20";
export const HISTORY_START = "2025-01-15";
const isDay = (s: any) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
export const clampDay = (s?: string | null) => {
  if (!isDay(s)) return HISTORY_END;
  return s! < HISTORY_START ? HISTORY_START : s! > HISTORY_END ? HISTORY_END : s!;
};
const round = (v: any, d = 2) => (typeof v === "number" ? Math.round(v * 10 ** d) / 10 ** d : v);

export async function context(asOfIn?: string | null) {
  const asOf = clampDay(asOfIn);
  const [ix, ths, sc] = await Promise.all([loadIndex(), loadThresholds(), loadScenario()]);
  const snap = snapshot(ix, asOf);
  const proj = projection(ix, snap, sc.assumptions);
  const signals = evaluate(snap, ths, proj);
  return { asOf, ix, snap, proj, signals, ths, sc };
}

export async function overview(asOf?: string | null) {
  const { snap, proj, signals } = await context(asOf);
  const t = snap.totals, tg = snap.target;
  const counts = { red: 0, amber: 0, green: 0, insufficient_data: 0 } as Record<string, number>;
  for (const s of signals) if (s.status in counts) counts[s.status]++;
  return {
    as_of: snap.as_of, phase: snap.phase, days_until_event: snap.days_until_event, event: { name: snap.event.name, starts: new Date(snap.event.starts).toISOString() },
    target: tg && { version: tg.version, effective_at: new Date(tg.effective).toISOString(), identified_goal: tg.identified_goal, registration_goal: tg.registration_goal, visitors_goal: tg.visitors_goal, budget: tg.budget },
    funnel: {
      spend: t.spend, identified_external: t.identified, identified_via_campaigns: t.identified - t.walk_in_identified, walk_in_identified: t.walk_in_identified,
      high_intent_leads: t.high_intent_leads, registrations: t.registrations, status_now: t.status,
      visitors: t.visitors, walk_in_visitors: t.walk_in_visitors, registered_visitors: t.visitors - t.walk_in_visitors, confirmed_visited: t.confirmed_visited, verified_admissions: t.verified_admissions, visitors_by_day: t.visitors_by_day,
    },
    rates: {
      identified_to_registered: round(t.identified_to_registered, 4), confirm_rate: round(t.confirm_rate, 4), show_up_rate: round(t.show_up_rate, 4),
      intent_rate_confirmed: round(t.intent_rate_confirmed, 4), cancel_rate: round(t.cancel_rate, 4), opt_out_rate: round(t.opt_out_rate, 4), form_completion: round(t.form_completion, 4),
    },
    unit_costs: { per_identified: round(t.cost_per_identified, 0), per_high_intent_lead: round(t.cost_per_high_intent_lead, 0), per_registration: round(t.cost_per_registration, 0), per_confirmed: round(t.cost_per_confirmed, 0), per_visitor: round(t.cost_per_visitor, 0) },
    vs_target: tg && {
      identified: round(t.identified / tg.identified_goal, 4), registrations: round(t.registrations / tg.registration_goal, 4),
      visitors: round(t.visitors / tg.visitors_goal, 4), budget_used: round(t.spend / tg.budget, 4),
    },
    projection: proj,
    anonymous_platform_counts: { impressions: t.impressions, clicks: t.clicks, landing_sessions: t.landing_sessions, anon_registration_starts: t.anon_registration_starts,
      note: "Anonymous platform events — not unique people; cannot be summed into a people count." },
    signal_counts: counts,
  };
}

export async function channelTable(asOf?: string | null, campaign_id?: string | null) {
  const { snap } = await context(asOf);
  const rows = snap.campaigns.filter((c) => !campaign_id || c.campaign_id === campaign_id);
  return rows.map((c) => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, typeof v === "number" ? round(v, 4) : v])));
}

export async function ownerTable(asOf?: string | null) {
  const { snap } = await context(asOf);
  return snap.owners.map((o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "number" ? round(v, 4) : v])));
}

export async function signals(asOf?: string | null, onlyAlerts = false) {
  const { signals: s } = await context(asOf);
  const out = s.map((x) => ({ ...x, value: round(x.value, 4) }));
  return onlyAlerts ? out.filter((x) => x.status === "red" || x.status === "amber") : out;
}

export async function timeseries(opts: { start?: string; end?: string; interval?: "day" | "week"; campaign_id?: string }) {
  const ix = await loadIndex();
  const start = clampDay(opts.start || HISTORY_START), end = clampDay(opts.end || HISTORY_END);
  return series(ix, start, end, opts.interval === "day" ? "day" : "week", opts.campaign_id || undefined);
}

export async function plan(override?: Partial<PlanScenario>) {
  const ix = await loadIndex();
  const sc = { ...(await loadScenario()) } as PlanScenario;
  if (override) {
    for (const k of ["allocation", "sponsor", "elasticity", "ops", "levers", "assumptions", "capacity"] as const) {
      if ((override as any)[k]) (sc as any)[k] = { ...(sc as any)[k], ...(override as any)[k] };
    }
  }
  const snapFinal = snapshot(ix, HISTORY_END);
  const m = planModel(snapFinal, sc);
  return { scenario: sc, ...m, channels: m.channels.map((c) => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, typeof v === "number" ? round(v, 1) : v]))) };
}

// ---------------- CRUD ----------------
export async function listCampaigns() {
  return q(`SELECT campaign_id, campaign_name, channel, target_audience, objective, owner_name, owner_id, status, notes,
    to_char(planned_start_at AT TIME ZONE 'UTC' + interval '5 hours 30 minutes', 'YYYY-MM-DD HH24:MI') || ' IST' AS planned_start_at, to_char(planned_end_at AT TIME ZONE 'UTC' + interval '5 hours 30 minutes', 'YYYY-MM-DD HH24:MI') || ' IST' AS planned_end_at, origin FROM campaigns ORDER BY campaign_id`);
}
const OWNERS: Record<string, string> = { T01: "Riya Kapoor", T02: "Kabir Shah", T03: "Meera Iyer", T04: "Arjun Verma", T05: "Nisha Rao", T06: "Dev Malhotra" };
export const ownerList = () => Object.entries(OWNERS).map(([owner_id, owner_name]) => ({ owner_id, owner_name }));

export async function updateCampaign(actor: string, id: string, patch: any) {
  const allowed = ["campaign_name", "status", "owner_id", "notes", "objective", "target_audience", "planned_end_at"];
  const sets: string[] = []; const vals: any[] = [];
  for (const k of allowed) if (patch[k] !== undefined) { vals.push(patch[k]); sets.push(`${k} = $${vals.length}`); }
  if (patch.owner_id && OWNERS[patch.owner_id]) { vals.push(OWNERS[patch.owner_id]); sets.push(`owner_name = $${vals.length}`); }
  if (!sets.length) throw new Error("Nothing to update");
  vals.push(id);
  return write(actor, "update", "campaign", id, patch, async (qq) => {
    const r = await qq(`UPDATE campaigns SET ${sets.join(", ")}, origin = 'app' WHERE campaign_id = $${vals.length} RETURNING campaign_id`, vals);
    if (!r.length) throw new Error(`Unknown campaign ${id}`);
    if (patch.campaign_name) await qq(`UPDATE daily_marketing SET campaign_name = $1 WHERE campaign_id = $2`, [patch.campaign_name, id]);
    return r[0];
  });
}

export async function listActivity(campaign_id?: string, limit = 400) {
  const vals: any[] = []; let where = "";
  if (campaign_id) { vals.push(campaign_id); where = `WHERE campaign_id = $1`; }
  return q(`SELECT activity_id, campaign_id, campaign_name, activity_date::text AS activity_date, impressions, clicks, reported_reach, landing_page_sessions,
    registration_starts, marketing_spend_inr, platform, origin FROM v_daily_marketing ${where} ORDER BY activity_date DESC, campaign_id LIMIT ${Math.min(limit, 2000)}`, vals);
}

const num = (v: any, name: string) => { const n = Number(v); if (!Number.isFinite(n)) throw new Error(`${name} must be a number`); return Math.round(n); };

export async function upsertActivity(actor: string, a: any) {
  if (!isDay(a.activity_date)) throw new Error("activity_date must be YYYY-MM-DD");
  if (a.activity_date < HISTORY_START || a.activity_date > HISTORY_END) throw new Error(`Date must be within ${HISTORY_START}..${HISTORY_END}`);
  const camp = (await q(`SELECT campaign_id, campaign_name, owner_name, owner_id FROM campaigns WHERE campaign_id = $1`, [a.campaign_id]))[0];
  if (!camp) throw new Error(`Unknown campaign ${a.campaign_id}`);
  const fields = { impressions: num(a.impressions ?? 0, "impressions"), clicks: num(a.clicks ?? 0, "clicks"), reported_reach: num(a.reported_reach ?? 0, "reported_reach"),
    landing_page_sessions: num(a.landing_page_sessions ?? 0, "landing_page_sessions"), registration_starts: num(a.registration_starts ?? 0, "registration_starts"),
    marketing_spend_inr: num(a.marketing_spend_inr ?? 0, "marketing_spend_inr") };
  if (a.activity_id) {
    return write(actor, "update", "daily_marketing", a.activity_id, { ...fields, activity_date: a.activity_date }, async (qq) => {
      const r = await qq(`UPDATE daily_marketing SET activity_date = $1, impressions = $2, clicks = $3, reported_reach = $4, landing_page_sessions = $5,
        registration_starts = $6, marketing_spend_inr = $7, origin = 'app' WHERE activity_id = $8 RETURNING activity_id`,
        [a.activity_date, fields.impressions, fields.clicks, fields.reported_reach, fields.landing_page_sessions, fields.registration_starts, fields.marketing_spend_inr, a.activity_id]);
      if (!r.length) throw new Error(`Unknown activity ${a.activity_id}`);
      return { activity_id: a.activity_id, updated_rows: r.length };
    });
  }
  const id = `APP-${a.campaign_id}-${Date.now().toString(36)}`;
  return write(actor, "create", "daily_marketing", id, { ...fields, activity_date: a.activity_date, campaign_id: a.campaign_id }, async (qq) => {
    await qq(`INSERT INTO daily_marketing (campaign_name, owner_name, activity_date, impressions, clicks, reported_reach, landing_page_sessions, registration_starts,
      marketing_spend_inr, platform, activity_id, campaign_id, owner_id, origin) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'growth center entry',$10,$11,$12,'app')`,
      [camp.campaign_name, camp.owner_name, a.activity_date, fields.impressions, fields.clicks, fields.reported_reach, fields.landing_page_sessions, fields.registration_starts, fields.marketing_spend_inr, id, a.campaign_id, camp.owner_id]);
    return { activity_id: id };
  });
}

export async function deleteActivity(actor: string, activity_id: string) {
  return write(actor, "delete", "daily_marketing", activity_id, {}, async (qq) => {
    const r = await qq(`DELETE FROM daily_marketing WHERE activity_id = $1 RETURNING activity_id`, [activity_id]);
    if (!r.length) throw new Error(`Unknown activity ${activity_id}`);
    return { deleted_rows: r.length };
  });
}

export async function listTargets() {
  return q(`SELECT row_id, to_char(effective_at AT TIME ZONE 'UTC' + interval '5 hours 30 minutes', 'YYYY-MM-DD HH24:MI') || ' IST' AS effective_at, identified_external_people_goal, registration_goal, unique_external_visitors_goal, marketing_budget_inr, target_version, origin FROM targets ORDER BY effective_at, row_id`);
}
export async function updateTarget(actor: string, row_id: number, patch: any) {
  const allowed = ["identified_external_people_goal", "registration_goal", "unique_external_visitors_goal", "marketing_budget_inr", "target_version"];
  const sets: string[] = []; const vals: any[] = [];
  for (const k of allowed) if (patch[k] !== undefined) { vals.push(k === "target_version" ? String(patch[k]) : num(patch[k], k)); sets.push(`${k} = $${vals.length}`); }
  if (!sets.length) throw new Error("Nothing to update");
  vals.push(row_id);
  return write(actor, "update", "target", String(row_id), patch, async (qq) => {
    const r = await qq(`UPDATE targets SET ${sets.join(", ")}, origin = 'app' WHERE row_id = $${vals.length} RETURNING row_id`, vals);
    if (!r.length) throw new Error(`Unknown target row ${row_id}`);
    return r[0];
  });
}

export async function listTasks(filter: { status?: string; owner_name?: string; campaign_id?: string } = {}) {
  const w: string[] = []; const vals: any[] = [];
  for (const k of ["status", "owner_name", "campaign_id"] as const) if (filter[k]) { vals.push(filter[k]); w.push(`${k} = $${vals.length}`); }
  return q(`SELECT id, title, description, owner_name, due_date::text AS due_date, status, priority, campaign_id, bet, metric, created_by, created_at::text AS created_at, updated_at::text AS updated_at
    FROM tasks ${w.length ? "WHERE " + w.join(" AND ") : ""} ORDER BY CASE status WHEN 'done' THEN 1 ELSE 0 END, due_date NULLS LAST, id DESC`, vals);
}
const TASK_STATUS = ["todo", "in_progress", "blocked", "done"], PRIORITY = ["low", "medium", "high"];
function cleanTask(t: any, partial = false) {
  const o: any = {};
  if (!partial || t.title !== undefined) { if (!t.title || String(t.title).trim().length < 3) throw new Error("Title is required"); o.title = String(t.title).slice(0, 200); }
  for (const k of ["description", "owner_name", "bet", "metric", "campaign_id"]) if (t[k] !== undefined) o[k] = t[k] === "" ? null : String(t[k]).slice(0, 2000);
  if (t.due_date !== undefined) { if (t.due_date && !isDay(t.due_date)) throw new Error("due_date must be YYYY-MM-DD"); o.due_date = t.due_date || null; }
  if (t.status !== undefined) { if (!TASK_STATUS.includes(t.status)) throw new Error(`status must be one of ${TASK_STATUS.join(", ")}`); o.status = t.status; }
  if (t.priority !== undefined) { if (!PRIORITY.includes(t.priority)) throw new Error(`priority must be one of ${PRIORITY.join(", ")}`); o.priority = t.priority; }
  return o;
}
export async function createTask(actor: string, t: any) {
  const o = cleanTask(t);
  const cols = Object.keys(o); const vals = cols.map((k) => o[k]);
  cols.push("created_by"); vals.push(actor === "copilot" ? "copilot" : "user");
  return write(actor, "create", "task", null, o, async (qq) =>
    (await qq(`INSERT INTO tasks (${cols.join(",")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(",")}) RETURNING id, title, owner_name, due_date::text AS due_date, status`, vals))[0]);
}
export async function updateTask(actor: string, id: number, patch: any) {
  const o = cleanTask(patch, true); const cols = Object.keys(o);
  if (!cols.length) throw new Error("Nothing to update");
  const vals = cols.map((k) => o[k]); vals.push(id);
  return write(actor, "update", "task", String(id), o, async (qq) => {
    const r = await qq(`UPDATE tasks SET ${cols.map((k, i) => `${k} = $${i + 1}`).join(", ")}, updated_at = now() WHERE id = $${vals.length} RETURNING id`, vals);
    if (!r.length) throw new Error(`Unknown task ${id}`);
    return r[0];
  });
}
export async function deleteTask(actor: string, id: number) {
  return write(actor, "delete", "task", String(id), {}, async (qq) => {
    const r = await qq(`DELETE FROM tasks WHERE id = $1 RETURNING id`, [id]);
    if (!r.length) throw new Error(`Unknown task ${id}`);
    return r[0];
  });
}

export async function updateThreshold(actor: string, id: string, patch: any) {
  const sets: string[] = []; const vals: any[] = [];
  for (const k of ["green", "red", "min_sample"]) if (patch[k] !== undefined) { const n = Number(patch[k]); if (!Number.isFinite(n)) throw new Error(`${k} must be a number`); vals.push(n); sets.push(`${k} = $${vals.length}`); }
  for (const k of ["action_scale", "action_change", "action_stop"]) if (patch[k] !== undefined) { vals.push(String(patch[k])); sets.push(`${k} = $${vals.length}`); }
  if (!sets.length) throw new Error("Nothing to update");
  vals.push(id);
  return write(actor, "update", "threshold", id, patch, async (qq) => {
    const r = await qq(`UPDATE thresholds SET ${sets.join(", ")}, updated_at = now() WHERE id = $${vals.length} RETURNING id`, vals);
    if (!r.length) throw new Error(`Unknown threshold ${id}`);
    return r[0];
  });
}

export async function savePlan(actor: string, payload: any) {
  const cur = await loadScenario();
  const next = { ...cur };
  for (const k of ["allocation", "sponsor", "elasticity", "ops", "levers", "assumptions", "capacity"]) if (payload[k]) next[k] = { ...cur[k], ...payload[k] };
  return write(actor, "update", "plan_scenario", "default", payload, async (qq) => {
    await qq(`UPDATE plan_scenario SET payload = $1::text::jsonb, updated_at = now() WHERE id = 'default'`, [JSON.stringify(next)]);
    return next;
  });
}

export async function findRegistrations(term: string) {
  const t = `%${term.trim()}%`;
  return q(`SELECT r.registration_id, r.person_id, r.person_name, r.campaign_id, r.campaign_name, to_char(r.registered_at AT TIME ZONE 'UTC' + interval '5 hours 30 minutes', 'YYYY-MM-DD HH24:MI') || ' IST' AS registered_at,
      (SELECT s.status FROM registration_status_as_of('2025-04-20T23:59:59+05:30') s WHERE s.registration_id = r.registration_id) AS current_status
    FROM v_registrations r JOIN people p ON p.person_id = r.person_id
    WHERE p.person_type = 'external' AND (r.registration_id ILIKE $1 OR r.person_id ILIKE $1 OR r.person_name ILIKE $1)
    ORDER BY r.registration_id LIMIT 25`, [t]);
}
export async function registrationHistory(registration_id: string) {
  return q(`SELECT history_id, status, to_char(effective_at AT TIME ZONE 'UTC' + interval '5 hours 30 minutes', 'YYYY-MM-DD HH24:MI') || ' IST' AS effective_at, origin FROM v_registration_history WHERE registration_id = $1 ORDER BY v_registration_history.effective_at, row_id`, [registration_id]);
}
export async function addStatusVersion(actor: string, registration_id: string, status: string, effective_at: string) {
  if (!["interested", "confirmed", "cancelled", "waitlisted"].includes(status)) throw new Error("Invalid status");
  if (Number.isNaN(Date.parse(effective_at))) throw new Error("effective_at must be a timestamp");
  const reg = (await q(`SELECT * FROM v_registrations WHERE registration_id = $1`, [registration_id]))[0];
  if (!reg) throw new Error(`Unknown registration ${registration_id}`);
  const hid = `APPH-${Date.now().toString(36)}`;
  return write(actor, "create", "registration_history", hid, { registration_id, status, effective_at }, async (qq) => {
    await qq(`INSERT INTO registration_history (person_name, campaign_name, owner_name, effective_at, status, history_id, registration_id, person_id, campaign_id, owner_id, origin)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'app')`, [reg.person_name, reg.campaign_name, reg.owner_name, effective_at, status, hid, registration_id, reg.person_id, reg.campaign_id, reg.owner_id]);
    return { history_id: hid };
  });
}

export async function auditLog(limit = 50) {
  return q(`SELECT id, at::text AS at, actor, action, entity, entity_id, detail FROM audit_log ORDER BY id DESC LIMIT ${Math.min(limit, 200)}`);
}

/** Header badge: rows that differ from the original 2025 data, and audit entries since the last reset. */
export async function meta() {
  const [e] = await q(`SELECT
    (SELECT count(*)::int FROM daily_marketing WHERE origin = 'app') + (SELECT count(*)::int FROM registration_history WHERE origin = 'app')
      + (SELECT count(*)::int FROM campaigns WHERE origin = 'app') + (SELECT count(*)::int FROM targets WHERE origin = 'app') AS edited_rows,
    (SELECT count(*)::int FROM audit_log WHERE id > COALESCE((SELECT max(id) FROM audit_log WHERE action = 'reset'), 0)) AS audit_since_reset,
    (SELECT count(*)::int FROM audit_log) AS audit_total,
    (SELECT value FROM app_meta WHERE key = 'data_version') AS data_version`);
  return e;
}

export async function dataHealth() {
  const ix = await loadIndex();
  const p = ix.ds.people;
  const types: Record<string, number> = {};
  for (const x of p) types[x.type] = (types[x.type] || 0) + 1;
  const ck = ix.ds.checkins;
  const res: Record<string, number> = {};
  for (const c of ck) { const k = `${c.result}/${c.verification}`; res[k] = (res[k] || 0) + 1; }
  const edited = await q(`SELECT 'daily_marketing' AS t, count(*)::int AS n FROM daily_marketing WHERE origin = 'app' UNION ALL SELECT 'registration_history', count(*)::int FROM registration_history WHERE origin = 'app'
    UNION ALL SELECT 'campaigns', count(*)::int FROM campaigns WHERE origin = 'app' UNION ALL SELECT 'targets', count(*)::int FROM targets WHERE origin = 'app'`);
  return {
    duplicate_rows_removed: Object.fromEntries(Object.entries(ix.ds.raw_counts).map(([k, v]) => [k, { raw_rows: v.rows, unique_ids: v.unique, duplicates_removed: v.rows - v.unique }])),
    person_types: types, checkin_outcomes_deduped: res, rows_edited_in_app: Object.fromEntries(edited.map((e) => [e.t, e.n])),
    rules: [
      "A selected date means the end of that day in Asia/Kolkata (IST); only records on/before it count.",
      "Exact import-retry copies are removed by stable ID (activity_id, interaction_id, history_id, event_id).",
      "People are counted by person_id (names can repeat). Only person_type = external counts toward targets.",
      "Registration status = latest full-state version on/before the date (same-instant tie → the version added later).",
      "Visitor = distinct external person with ≥1 admitted + verified check-in. Walk-ins (no registration) count as visitors.",
      "Platform reach/impressions/clicks/sessions are anonymous event counts — never summed into people.",
      "Spend = net posted INR (negative values are vendor credits).",
    ],
  };
}

// ---------------- Read-only SQL for the Copilot ----------------
const BLOCK = /\b(insert|update|delete|drop|alter|create|grant|revoke|truncate|copy|call|do|set|reset|vacuum|lock|listen|notify|prepare|execute|comment|security|pg_sleep|dblink|lo_import|lo_export)\b/i;
// The Copilot's SQL may read ONLY these: de-duplicated, external-people-only views (+ people-free setup tables).
export const SQL_ALLOW = ["v_people_external", "v_visits_external", "v_registrations_external", "v_registration_history_external",
  "registration_status_external_as_of", "v_interactions_external", "v_marketing_dedup", "campaigns", "targets", "event"];
let relNames: string[] | null = null;
async function allRelationNames() {
  if (relNames) return relNames;
  const rows = await q(`SELECT c.relname AS n FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace WHERE ns.nspname = 'public' AND c.relkind IN ('r','v','m','f','p')
                        UNION SELECT p.proname FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace WHERE ns.nspname = 'public'`);
  relNames = rows.map((r: any) => String(r.n));
  return relNames;
}
export async function readonlySql(sqlIn: string) {
  const sql = String(sqlIn || "").trim().replace(/;\s*$/, "");
  if (!/^(select|with)\b/i.test(sql)) throw new Error("Only a single SELECT/WITH query is allowed.");
  if (sql.includes(";")) throw new Error("Only one statement is allowed.");
  if (BLOCK.test(sql)) throw new Error("Query contains a blocked keyword.");
  if (/\b(pg_\w+|information_schema|public\s*\.)/i.test(sql)) throw new Error("System catalogs and schema-qualified names are not allowed.");
  const code = sql.replace(/'(?:[^']|'')*'/g, "''"); // ignore string literals when checking relation names
  // a name counts as a relation reference unless it is only used as an alias ("AS people")
  const refs = (n: string) => [...code.matchAll(new RegExp(`\\b${n}\\b`, "gi"))].some((m) => !/\bas\s+$/i.test(code.slice(0, m.index)));
  const banned = (await allRelationNames()).filter((n) => !SQL_ALLOW.includes(n) && refs(n));
  if (banned.length) throw new Error(`Not allowed: ${banned.join(", ")}. Read only the clean external-people views: ${SQL_ALLOW.join(", ")}.`);
  const d = await driver();
  return d.tx(async (qq) => {
    await qq(`SET TRANSACTION READ ONLY`);
    try { await qq(`SET LOCAL statement_timeout = '5s'`); } catch { /* not supported everywhere */ }
    const rows = await qq(`SELECT * FROM (${sql}) AS _copilot_q LIMIT 200`);
    return { row_count: rows.length, rows: rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : typeof v === "bigint" ? Number(v) : typeof v === "string" && /^-?(0|[1-9]\d*)(\.\d+)?$/.test(v) && v.length <= 15 ? Number(v) : v]))) }; // bigint/numeric come back as strings
  });
}

export { dayOf };
