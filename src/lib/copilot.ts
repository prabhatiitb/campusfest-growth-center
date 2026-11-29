import * as svc from "./service";
import { aggregateOwners, engagementVsShowup, attendanceByDay } from "./engine";
import fieldGuide from "../../data/seed/field_guide.json";

// ---------------- Model and time budget ----------------
// Fast Flash models first. Gemini 3.8 Flash rejects thinkingLevel "minimal", so it runs with "low".
type ModelSpec = { id: string; thinking: string | null };
const thinkingFor = (id: string) => (/3\.8|pro/.test(id) ? "low" : "minimal");
export const MODELS = (): ModelSpec[] =>
  [...new Set([process.env.GEMINI_MODEL || "gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.8-flash"])].map((id) => ({ id, thinking: thinkingFor(id) }));
const RETRYABLE = new Set([429, 500, 502, 503, 504]);
const budget = () => Number(process.env.COPILOT_BUDGET_MS) || 30000; // answer target (the function itself may run 300 s)
const PER_CALL_MS = 12000;           // one slow model call must not eat the whole budget
export const MAX_TOOL_ROUNDS = 3;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
class Busy extends Error {}
// Gemini's RetryInfo.retryDelay looks like "31s" or "1h28m7.19s"
export function parseRetryDelay(t: string): number | null {
  const m = t.match(/"retryDelay":\s*"([^"]+)"/); if (!m) return null;
  let ms = 0; for (const [, v, u] of m[1].matchAll(/(\d+(?:\.\d+)?)(h|m(?!s)|s|ms)/g)) ms += Number(v) * (u === "h" ? 3600e3 : u === "m" ? 60e3 : u === "s" ? 1e3 : 1);
  return ms || null;
}
const exhausted = new Map<string, number>(); // model → time its daily quota is expected back (this instance)
const API = (m: string) => `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`;

export type ChatTurn = { role: "user" | "model"; text: string };
export type TaskDraft = { title: string; description: string; owner_name: string | null; due_date: string | null; priority: string; campaign_id: string | null; bet: string | null; metric: string | null; rationale: string };
export type ToolTrace = { name: string; args: any; ok: boolean; summary: string; ms?: number };
export type CopilotEvent = { type: "status"; text: string } | { type: "tool"; name: string; label: string };

const S = (type: string, description: string, extra: any = {}) => ({ type, description, ...extra });
const DATE = S("STRING", "Snapshot date YYYY-MM-DD between 2025-01-15 and 2025-04-20 (end of day IST). Default: the date selected in the app.");

export const TOOL_DECLARATIONS = [
  { name: "get_snapshot", description: "START HERE for almost every metric question — one call is usually enough. Returns, as of a date: funnel totals vs the active target; per-campaign metrics (spend, identified, high-intent leads, registered, confirmed, cancelled, visitors, ₹ per lead / registration / confirmed / visitor, intent rate, show-up, cancel rate); per-owner metrics with the same fields; active red/amber signals. After the event each campaign also has visitors_who_downloaded_brochure, visitors_who_asked_a_question and visitors_with_brochure_or_question (among that campaign's visitors). exclude_campaign_ids recomputes the owner roll-up and campaign list without those campaigns.",
    parameters: S("OBJECT", "", { properties: { as_of: DATE, exclude_campaign_ids: S("ARRAY", "Campaign ids to leave out, e.g. [\"C03\"]", { items: { type: "STRING" } }) } }) },
  { name: "engagement_vs_showup", description: "For 'did X increase turnout / show-up?' questions. Among confirmed registrants on the date: show-up rate and sample size for people who had an interaction of the given type vs those who did not, plus whether exposure was randomised or had a holdout.",
    parameters: S("OBJECT", "", { properties: { as_of: DATE, event_type: S("STRING", "Interaction type", { enum: ["nurture_email_sent", "nurture_email_opened", "nurture_email_clicked", "brochure_download", "event_question_submitted", "page_visit", "registration_start", "opted_out"] }), campaign_id: S("STRING", "Optional C01–C07") }, required: ["event_type"] }) },
  { name: "get_attendance", description: "Festival attendance by day: unique verified external visitors per IST day, first-time and returning visitors, visitors on both days, total unique, and visitor_segments = Day-1-only / Day-2-only / both-days, each split into registered vs walk-in (walk-in = visitor with no registration). Use for any per-day, only-one-day, both-days, repeat-visit or registered-vs-walk-in attendance question — never SQL.",
    parameters: S("OBJECT", "", { properties: { as_of: DATE } }) },
  { name: "simulate_plan", description: "What-if on the 2027 Mumbai plan model (calibrated on 2025 channel economics). To shift money between channels pass `moves` (e.g. ₹20,000 from C02 Paid Social to C05 Student Referrals); they are applied to the saved plan. Returns before vs after for Base and Stretch (unique visitors, ₹/visitor marketing-only and all-in incl. sponsor + ₹25k B4/B5 ops) and the changed channels. Nothing is saved.",
    parameters: S("OBJECT", "", { properties: {
      moves: S("ARRAY", "Budget shifts applied to the saved plan", { items: { type: "OBJECT", properties: { from_campaign_id: { type: "STRING" }, to_campaign_id: { type: "STRING" }, amount_inr: { type: "NUMBER" } }, required: ["from_campaign_id", "to_campaign_id", "amount_inr"] } }),
      allocation: S("OBJECT", "Absolute INR marketing budget per campaign id (overrides the saved plan for those ids)"),
      sponsor: S("OBJECT", "Absolute INR sponsor co-funding per campaign id"),
      levers: S("OBJECT", "Optional: reg_floor, showup_floor, squad_rate, walkin_rate_stretch (0–1)") } }) },
  { name: "get_overview", description: "Portfolio funnel detail as of a date incl. anonymous platform counts, visitors by day, projection method. Prefer get_snapshot.",
    parameters: S("OBJECT", "", { properties: { as_of: DATE } }) },
  { name: "get_channel_metrics", description: "Full per-campaign metric detail (platform counts, form completion, opt-outs). Prefer get_snapshot.",
    parameters: S("OBJECT", "", { properties: { as_of: DATE, campaign_id: S("STRING", "Optional campaign id C01–C07") } }) },
  { name: "get_owner_metrics", description: "Per-owner metric detail. Prefer get_snapshot.", parameters: S("OBJECT", "", { properties: { as_of: DATE } }) },
  { name: "get_signals", description: "Every decision threshold (scale/change/stop) as of a date with value, sample size and recommended action.",
    parameters: S("OBJECT", "", { properties: { as_of: DATE, only_alerts: S("BOOLEAN", "Return only red and amber signals") } }) },
  { name: "get_timeseries", description: "Daily or weekly cumulative series between two dates (spend, identified, high-intent leads, registrations, confirmed, cancelled, visitors, per-period increments). Use for trend / 'when did it change' questions.",
    parameters: S("OBJECT", "", { properties: { start: S("STRING", "YYYY-MM-DD"), end: S("STRING", "YYYY-MM-DD"), interval: S("STRING", "day or week", { enum: ["day", "week"] }), campaign_id: S("STRING", "Optional C01–C07") } }) },
  { name: "list_tasks", description: "List execution tasks (owner, due date, status, linked bet/metric/campaign).", parameters: S("OBJECT", "", { properties: { status: S("STRING", "todo | in_progress | blocked | done"), owner_name: S("STRING", "Owner name") } }) },
  { name: "list_campaigns", description: "Campaign setup: id, name, channel, owner, status, audience, objective, planned dates.", parameters: S("OBJECT", "", { properties: {} }) },
  { name: "recent_changes", description: "Audit log of recent edits in the app (who changed what, when). Use when asked what changed or why numbers moved.", parameters: S("OBJECT", "", { properties: { limit: S("INTEGER", "Max rows (default 20)") } }) },
  { name: "run_readonly_sql", description: "LAST RESORT: one read-only SELECT, only when no other tool fits. It can read ONLY these clean views — every one is de-duplicated by stable ID and contains external people only (internal, staff and test people are already removed): v_people_external(person_id, person_name, first_seen_at, first_touch_source, first_campaign_id, owner_id); v_visits_external(event_id, person_id, registration_id, campaign_id, occurred_at, visit_day_ist, source) = admitted + verified check-ins only; v_registrations_external(registration_id, person_id, campaign_id, owner_id, registered_at); v_registration_history_external(history_id, registration_id, person_id, campaign_id, status, effective_at); registration_status_external_as_of(ts timestamptz) → latest status per registration on/before ts; v_interactions_external(interaction_id, person_id, campaign_id, occurred_at, event_type, detail); v_marketing_dedup(activity_id, activity_date, campaign_id, impressions, clicks, reported_reach, landing_page_sessions, registration_starts, marketing_spend_inr); plus campaigns, targets, event. Raw tables and any other view are rejected. Count DISTINCT person_id. Timestamps are timestamptz; IST = UTC+05:30. The result includes the engine's canonical totals for cross-checking. Max 200 rows.",
    parameters: S("OBJECT", "", { properties: { sql: S("STRING", "A single SELECT or WITH query") }, required: ["sql"] }) },
  { name: "get_data_dictionary", description: "Field guide for every source table and field, plus data-quality rules.", parameters: S("OBJECT", "", { properties: {} }) },
  { name: "draft_task", description: "Draft (NOT create) an execution task for the user to confirm in the UI. Use when the user asks to create/assign/schedule an action. Saved only if the user clicks Confirm.",
    parameters: S("OBJECT", "", { properties: {
      title: S("STRING", "Short imperative title"), description: S("STRING", "What to do and the evidence behind it, with numbers"),
      owner_name: S("STRING", "Owner, e.g. the campaign owner"), due_date: S("STRING", "YYYY-MM-DD"), priority: S("STRING", "low | medium | high", { enum: ["low", "medium", "high"] }),
      campaign_id: S("STRING", "Related campaign id"), bet: S("STRING", "Related bet B1–B5 or guardrail"), metric: S("STRING", "Metric to watch"),
      rationale: S("STRING", "One-line why") }, required: ["title", "description"] }) },
];

const TOOL_LABEL: Record<string, string> = {
  get_snapshot: "Reading funnel, channel and owner metrics…", get_attendance: "Reading attendance by festival day…", engagement_vs_showup: "Comparing show-up for engaged vs not-engaged registrants…",
  simulate_plan: "Running the 2027 plan model…", get_overview: "Reading the funnel overview…", get_channel_metrics: "Reading channel metrics…",
  get_owner_metrics: "Reading owner metrics…", get_signals: "Checking thresholds…", get_timeseries: "Reading the time series…", list_tasks: "Reading tasks…",
  list_campaigns: "Reading campaign setup…", recent_changes: "Reading the audit trail…", run_readonly_sql: "Running a read-only SQL query…",
  get_data_dictionary: "Reading the field guide…", draft_task: "Drafting a task for you to confirm…",
};

// What the data does and does not contain. Questions about the "missing" list are refused without tool calls.
export const DATA_SCOPE = {
  available: "per-day marketing spend and anonymous platform counts per campaign; people (external/internal, first-touch campaign, first-seen time); interactions (page visits, brochure downloads, questions, registration starts, nurture emails sent/opened/clicked, opt-outs); registrations with full status history; gate check-ins (result, verification, time); targets; campaign owners; app tasks, thresholds and the 2027 plan",
  missing: [
    ["college / institution of a person", "visitors or registrations by campaign (College Partnerships and Campus Ambassadors are campaigns, not colleges)"],
    ["age, gender or year of study", "visitors by campaign or by first-touch source"],
    ["city / locality / home location", "visitors by campaign"],
    ["bank receipts, cash collected, ticket revenue", "marketing spend by campaign and date"],
    ["reel / video watch time, followers, likes, shares", "impressions, clicks and landing sessions by campaign (anonymous counts)"],
    ["ad creative, copy or which creative ran", "spend, clicks and high-intent leads by campaign and date"],
    ["individual sponsor cash for attendee growth (no sponsor ledger is loaded)", "the 2027 plan's assumed sponsor co-funding in the planner"],
    ["satisfaction, NPS, dwell time, exits, on-site spending", "verified admissions and visitors by day"],
    ["competitor festivals, weather, market facts", "the 2025 funnel by campaign"],
  ] as [string, string][],
};

export function systemPrompt(ctx: { as_of: string; page: string }) {
  return `You are the Growth Copilot inside "CampusFest Growth Center" (attendee growth). Data: CampusFest 2025 attendee dataset (fictional; 15 Jan–20 Apr 2025; event 12–13 Apr 2025; IST; INR) plus app tables (tasks, thresholds, 2027 plan). Users edit data in the app, so take every number from a tool result in THIS turn.
User is on "${ctx.page}", app date ${ctx.as_of}. DATE RULE: use ${ctx.as_of} unless the user names a date; if an earlier user turn in this chat named a date, keep using it for follow-ups until they change it. A date = end of that day IST.

DATA SCOPE. Available: ${DATA_SCOPE.available}.
NOT in the data: ${DATA_SCOPE.missing.map(([m]) => m).join("; ")}.
If a question needs a field that is not in the data, reply IMMEDIATELY WITHOUT calling any tool: "The data can't answer that: there is no <field> field." then one line suggesting the closest answerable question. Closest alternatives: ${DATA_SCOPE.missing.map(([m, a]) => `${m.split(/[,(/]/)[0].trim()} → ${a}`).join("; ")}.

NUMBERS RULE: every figure in your answer must come from a tool you call in THIS turn. Never reuse numbers from earlier turns — for follow-ups, call the tool again (with the date the user asked for). "(source: …)" may name only tools you called in this turn.

EXCLUSION FILTERS vs COUNTERFACTUALS: "without X", "excluding X", "except X", "minus X" next to a metric (cost, ₹/visitor, rate, show-up, spend) is an EXCLUSION FILTER — call get_snapshot with exclude_campaign_ids and report the recomputed metric. Only a question about a hypothetical past outcome ("would have…", "if we had (never/not)…", "had we not…", "if we hadn't…", "what would have happened if…") is a counterfactual.
MULTI-PART QUESTIONS: answer every part, in order (e.g. "which campaigns does X own, and what is her ₹/visitor without Y?" → list the campaigns X owns, then the recomputed figure).

CAUSAL AND COUNTERFACTUAL QUESTIONS ("did X increase / cause / drive Y?", "if we had never…", "would have…", "what if we hadn't…"): for engagement use engagement_vs_showup; for a channel use get_snapshot. For a counterfactual about a channel, LEAD with: "<Channel> has N first-touch-attributed visitors; with no holdout in 2025, the true loss is somewhere between 0 and N, because some would likely have come via other channels." Never state N as the number lost. Then suggest a 2027 geo holdout (randomly hold the channel out of some colleges/areas) to measure it. Report the observed comparison with both rates and sample sizes (e.g. 77.2% of n=626 vs 76.9% of n=1,874), state whether there was randomisation or a holdout (2025 had neither), and never claim causation without one. Say what test would answer it (e.g. a randomised holdout in 2027).

SPEND GATE: the ₹150 gate applies only to NEW spend: (new spend − old spend on the same channels) ÷ extra visitors. A budget-neutral reallocation (moving money between channels) adds ₹0 of spend, so the gate does not apply: report net visitors gained and the new average ₹/visitor, and say the gate doesn't apply. Never divide the moved amount by the visitor change.

TOTALS: if run_readonly_sql returns a total (visitors, registrations, confirmed, identified, spend) that differs from its canonical_totals, do not present the query total as fact — report the canonical figure and flag the discrepancy. Use get_attendance for per-day attendance, never SQL, and include its answer_line figures (per-day uniques, first-time vs returning, both days, total). For "only on Day N" or registered-vs-walk-in splits, quote visitor_segments / segments_line (Day 1 only + Day 2 only + both days = total unique). Write "walk-ins".

TOOLS: get_snapshot answers most questions in one call (campaign and owner tables carry spend, counts and unit costs). "How many of <campaign>'s visitors had downloaded the brochure / asked a question?" → get_snapshot fields visitors_who_downloaded_brochure / visitors_who_asked_a_question (the population is visitors, not confirmed registrants; don't use engagement_vs_showup or SQL for this). For a what-if on the 2027 plan, call simulate_plan with moves, and ALWAYS report both Base and Stretch as before → after with the change (e.g. "Base 3,158 → 3,198 (+40); Stretch 4,679 → 4,715 (+36)"). If you need several tools, request them in the SAME turn (parallel). At most ${MAX_TOOL_ROUNDS} tool rounds.
Definitions (applied in tools): duplicates removed by stable IDs; external people only; visitor = ≥1 admitted + verified check-in; walk-ins = visitors with no registration; show-up = confirmed registrants who visited ÷ confirmed; status = latest version on/before the date; high-intent lead = identified person who downloaded the brochure or asked a question, credited to their first campaign. Before 12 Apr 2025 show-up and ₹/visitor do not exist yet — say so and use intent rate / projection.
Campaigns: C01 Campus Ambassadors, C02 Paid Social, C03 Creator Partners, C04 College Partnerships, C05 Student Referrals, C06 Organic Search, C07 Community Groups. 2027 plan: ₹3L marketing reallocated (Base) + ₹1L sponsor and ₹25k B4/B5 ops (Stretch); bets B1–B5; spend gate ≤₹150 per extra visitor; stop line >₹200 per high-intent lead.

ANSWER FORMAT: first line = the direct answer with the arithmetic (e.g. "Nisha Rao: ₹75,000 ÷ 475 confirmed = ₹158"). Then ≤4 short bullets of supporting numbers, ending with "(source: <tool>, as of <date>)". Whole rupees with Indian grouping (₹1,07,000); rates to 1 decimal (77.0%). Under ~120 words. Label interpretation as such. Owner ↔ campaign facts come only from campaigns_owned in get_snapshot; with exclude_campaign_ids, say the campaign was excluded — never that the owner doesn't own it. Flag samples under 50. A value past a threshold but listed in too_few_to_call is NOT red: say "too few leads to call (n = …)". For an action request, call draft_task and tell the user to press Confirm — never say a task was created. Plain text, no tables.`;
}

// ---------------- Tool output shaping: whole ₹, rates as % with 1 decimal ----------------
const CUR_KEY = /(spend|cost|budget|inr|sponsor|money|allocation|^ops)/i;
const RATE_KEY = /(_rate|_rate_confirmed|completion|identified_to_registered|_share)$/i;
const r0 = (v: number) => Math.round(v), r1 = (v: number) => Math.round(v * 10) / 10;
export function forModel(v: any, key = "", parent = ""): any {
  if (Array.isArray(v)) return v.map((x) => forModel(x, key, parent));
  if (v && typeof v === "object") {
    const out: any = {};
    const ratioUnit = v.unit === "ratio";
    const inrUnit = v.unit === "INR";
    for (const [k, x] of Object.entries(v)) {
      if (typeof x === "number" && ((RATE_KEY.test(k) && Math.abs(x) <= 1.5) || parent === "vs_target" || (ratioUnit && k === "value"))) { out[`${k}_pct`] = r1(x * 100); continue; }
      if (typeof x === "number" && inrUnit && /^(value|green_max|red_min|threshold)/.test(k)) { out[k] = r0(x); continue; }
      out[k] = forModel(x, k, key);
    }
    return out;
  }
  if (typeof v === "number") return CUR_KEY.test(key) || CUR_KEY.test(parent) ? r0(v) : Number.isInteger(v) ? v : Math.round(v * 100) / 100;
  return v;
}

const metricRow = (c: any) => ({
  spend_inr: r0(c.spend), identified: c.identified, high_intent_leads: c.high_intent_leads, registered: c.registrations, confirmed: c.status.confirmed,
  cancelled: c.status.cancelled, confirmed_with_intent: c.confirmed_with_intent, visitors: c.visitors, confirmed_who_visited: c.confirmed_visited,
  cost_per_high_intent_lead_inr: c.cost_per_high_intent_lead === null ? null : r0(c.cost_per_high_intent_lead),
  cost_per_registration_inr: c.cost_per_registration === null ? null : r0(c.cost_per_registration),
  cost_per_confirmed_inr: c.cost_per_confirmed === null ? null : r0(c.cost_per_confirmed),
  cost_per_visitor_inr: c.cost_per_visitor === null ? null : r0(c.cost_per_visitor),
  intent_rate_pct: c.intent_rate_confirmed === null ? null : r1(c.intent_rate_confirmed * 100),
  show_up_pct: c.show_up_rate === null ? null : r1(c.show_up_rate * 100),
  cancel_rate_pct: c.cancel_rate === null ? null : r1(c.cancel_rate * 100),
});

// Among a campaign's visitors (registered, credited to the campaign, ≥1 verified admission): how many had each engagement by the date.
function visitorEngagement(ix: any, asOfDay: string, campaignId: string) {
  const asOf = new Date(`${asOfDay}T23:59:59.999+05:30`).getTime();
  let b = 0, qn = 0, any = 0;
  for (const r of ix.regs) {
    if (r.campaign_id !== campaignId || ix.regByPerson.get(r.person_id) !== r) continue;
    const v = ix.visitFirst.get(r.person_id); if (!v || v.t > asOf) continue;
    const ev = (ix.eventsByPerson.get(r.person_id) || []).filter((i: any) => i.t <= asOf);
    const hb = ev.some((i: any) => i.type === "brochure_download"), hq = ev.some((i: any) => i.type === "event_question_submitted");
    if (hb) b++; if (hq) qn++; if (hb || hq) any++;
  }
  return { visitors_who_downloaded_brochure: b, visitors_who_asked_a_question: qn, visitors_with_brochure_or_question: any };
}

export async function getSnapshot(asOfIn: string, exclude: string[] = []) {
  const { snap, proj, signals, ix: ctxIx } = await svc.context(asOfIn);
  const t = snap.totals, tg = snap.target, post = snap.phase !== "pre_event";
  const ex = exclude.map((x) => String(x).toUpperCase());
  const owners = ex.length ? aggregateOwners(snap.campaigns as any, post, ex) : snap.owners;
  const counts: Record<string, number> = { red: 0, amber: 0, green: 0, insufficient_data: 0 };
  for (const s of signals) if (s.status in counts) counts[s.status]++;
  const pctOf = (a: number, b: number | undefined) => (b ? r1((100 * a) / b) : null);
  return {
    as_of: snap.as_of, phase: snap.phase, days_until_event: snap.days_until_event,
    active_target: tg && { version: tg.version, identified_goal: tg.identified_goal, registration_goal: tg.registration_goal, visitors_goal: tg.visitors_goal, budget_inr: tg.budget },
    funnel_totals: {
      ...metricRow(t), walk_in_visitors: t.walk_in_visitors, registered_visitors: t.visitors - t.walk_in_visitors, admission_entries: t.verified_admissions,
      progress_vs_target_pct: tg && { identified: pctOf(t.identified, tg.identified_goal), registrations: pctOf(t.registrations, tg.registration_goal), visitors: pctOf(t.visitors, tg.visitors_goal), budget_used: pctOf(t.spend, tg.budget) },
      projected_visitors_on_event_day: post ? null : proj.projected_visitors,
    },
    campaigns: snap.campaigns.filter((c) => !ex.includes(c.campaign_id)).map((c) => ({ campaign_id: c.campaign_id, campaign: c.campaign_name, channel: c.channel, owner: c.owner_name, ...metricRow(c), ...(post ? visitorEngagement(ctxIx, snap.as_of, c.campaign_id) : {}) })),
    owners: owners.map((o: any) => {
      const owned = snap.campaigns.filter((c) => c.owner_id === o.owner_id);
      const excludedHere = owned.filter((c) => ex.includes(c.campaign_id));
      return { owner: o.owner_name,
        campaigns_owned: owned.map((c) => `${c.campaign_name} (${c.campaign_id})`),
        ...(ex.length ? { campaigns_in_these_figures: o.campaigns, excluded_from_these_figures: excludedHere.map((c) => `${c.campaign_name} (${c.campaign_id})`) } : {}),
        ...metricRow(o) };
    }),
    excluded_campaign_ids: ex,
    ...(ex.length ? { excluded_campaigns: snap.campaigns.filter((c) => ex.includes(c.campaign_id)).map((c) => ({ campaign_id: c.campaign_id, campaign: c.campaign_name, owner: c.owner_name, ...metricRow(c) })) } : {}),
    ...(ex.length ? { totals_without_excluded: (() => {
      const xs = snap.campaigns.filter((c) => ex.includes(c.campaign_id));
      const sumK = (k: string) => xs.reduce((a, c: any) => a + (k === "confirmed" ? c.status.confirmed : c[k] || 0), 0);
      return { note: "funnel_totals INCLUDE every campaign. These are the totals with the excluded campaigns' attributed people removed (walk-ins kept). For a counterfactual this is a lower bound on visitors, not a forecast.",
        visitors: t.visitors - sumK("visitors"), registered: t.registrations - sumK("registrations"), confirmed: t.status.confirmed - sumK("confirmed"), spend_inr: r0(t.spend - sumK("spend")) };
    })() } : {}),
    attendance_by_day: post ? (({ days, visited_on_all_days, total_unique_visitors }) => ({ days: days.map((d: any) => ({ day: d.day, label: d.label, unique_visitors: d.unique_visitors, first_time_visitors: d.first_time_visitors })), visited_on_both_days: visited_on_all_days, total_unique_visitors }))(attendanceByDay((await svc.context(asOfIn)).ix, snap.as_of)) : null,
    signals: { counts, alerts: signals.filter((s) => s.status === "red" || s.status === "amber").map((s) => ({ rule: s.label, scope: s.scope_name, status: s.status, value: s.value === null ? null : s.unit === "ratio" ? `${r1(s.value * 100)}%` : s.unit === "INR" ? `₹${r0(s.value)}` : r1(s.value), sample: s.sample, action: s.action })),
      too_few_to_call: signals.filter((s) => s.status === "insufficient_data" && s.value !== null).map((s) => ({ rule: s.label, scope: s.scope_name, value: s.unit === "ratio" ? `${r1(s.value! * 100)}%` : s.unit === "INR" ? `₹${r0(s.value!)}` : r1(s.value!), sample: s.sample, note: "below the minimum sample, so no red/amber call yet" })) },
    notes: [
      "funnel_totals cover all campaigns plus walk-ins; visitors include walk-ins; show_up_pct = confirmed_who_visited ÷ confirmed (walk-ins excluded).",
      "admission_entries = verified admitted check-in EVENTS (gate entries), not people: one person can enter several times. People = visitors (registered_visitors + walk_in_visitors). Never decompose admission_entries into people.",
      "campaign visitors = registered people credited to the campaign with a verified admission (any status); ₹/visitor = spend ÷ those visitors.",
      "visitors_who_downloaded_brochure / visitors_who_asked_a_question / visitors_with_brochure_or_question = among that campaign's visitors, people with that interaction by the date (any campaign's page). Use these for 'how many of the visitors had …' questions — no SQL needed.",
      "intent_rate_pct = confirmed_with_intent ÷ confirmed (confirmed registrants who downloaded the brochure or asked a question); show_up_pct = confirmed_who_visited ÷ confirmed.",
      post ? "Event has happened: show-up and ₹/visitor are actuals." : "Before the event (12 Apr 2025): show-up and ₹/visitor are null; use intent_rate_pct and projected visitors.",
    ],
  };
}

// ₹150 gate applies only to NEW money: (new spend − old spend) ÷ extra visitors. Budget-neutral moves add ₹0, so it doesn't apply.
function gateVerdict(p0: any, p1: any) {
  const sum = (o: any) => Object.values(o || {}).reduce((a: number, b: any) => a + (Number(b) || 0), 0);
  const incMkt = sum(p1.scenario.allocation) - sum(p0.scenario.allocation);
  const incSponsor = sum(p1.scenario.sponsor) - sum(p0.scenario.sponsor);
  const dBase = p1.base.unique_visitors - p0.base.unique_visitors, dStretch = p1.stretch.unique_visitors - p0.stretch.unique_visitors;
  const neutral = incMkt === 0 && incSponsor === 0;
  return {
    incremental_spend_inr: { marketing: incMkt, sponsor: incSponsor },
    budget_neutral: neutral,
    net_visitors_gained: { base: dBase, stretch: dStretch },
    new_average_cost_per_visitor_inr: { base_marketing: p1.base.cost_per_visitor, stretch_all_in: p1.stretch.cost_per_visitor_all_in },
    spend_gate: neutral
      ? { applies: false, reason: "Budget-neutral reallocation: incremental spend is ₹0, so the ₹150 gate does not apply. Judge it by net visitors gained and the new average ₹/visitor." }
      : { applies: true, incremental_cost_per_extra_visitor_inr: dBase > 0 ? Math.round(incMkt / dBase) : null, passes: dBase > 0 ? incMkt / dBase <= 150 : false,
          rule: "(new marketing spend − saved-plan spend) ÷ extra Base visitors ≤ ₹150" },
  };
}

async function simulate(args: any) {
  const p0 = await svc.plan();
  const alloc = { ...p0.scenario.allocation, ...(args?.allocation || {}) } as Record<string, number>;
  const moves = Array.isArray(args?.moves) ? args.moves : [];
  for (const mv of moves) {
    const f = String(mv.from_campaign_id || "").toUpperCase(), to = String(mv.to_campaign_id || "").toUpperCase(), amt = Math.round(Number(mv.amount_inr) || 0);
    if (!(f in alloc) || !(to in alloc)) throw new Error(`Unknown campaign in move ${f} → ${to}`);
    if (amt <= 0) throw new Error("amount_inr must be positive");
    if (alloc[f] < amt) throw new Error(`${f} only has ₹${alloc[f]} allocated`);
    alloc[f] -= amt; alloc[to] += amt;
  }
  const p1 = await svc.plan({ allocation: alloc, sponsor: args?.sponsor, levers: args?.levers } as any);
  const pick = (p: any) => ({ unique_visitors: p.unique_visitors, marketing_spend_inr: p.marketing_spend, sponsor_inr: p.sponsor_money, ops_inr: p.ops_cost, cost_per_visitor_marketing_inr: p.cost_per_visitor, cost_per_visitor_all_in_inr: p.cost_per_visitor_all_in });
  const changed = p1.channels.filter((c: any) => c.spend !== (p0.scenario.allocation as any)[c.campaign_id] || args?.sponsor || args?.levers);
  return {
    moves_applied: moves, saved_plan_unchanged: true,
    before: { base: pick(p0.base), stretch: pick(p0.stretch) }, after: { base: pick(p1.base), stretch: pick(p1.stretch) },
    delta_visitors: { base: p1.base.unique_visitors - p0.base.unique_visitors, stretch: p1.stretch.unique_visitors - p0.stretch.unique_visitors },
    changed_channels: changed.map((c: any) => { const b = p0.channels.find((x: any) => x.campaign_id === c.campaign_id)!; return { campaign_id: c.campaign_id, campaign: c.campaign_name, budget_before_inr: b.spend, budget_after_inr: c.spend, base_visitors_before: Math.round(b.visitors), base_visitors_after: Math.round(c.visitors), stretch_visitors_before: Math.round(b.stretch_visitors), stretch_visitors_after: Math.round(c.stretch_visitors) }; }),
    capacity_ceiling: p1.capacity_ceiling, over_capacity: p1.over_capacity,
    ...gateVerdict(p0, p1),
    model_note: "Assumption [A]: diminishing returns per channel (elasticity 0.85 peer, 0.6 paid, 0.5 organic).",
  };
}

// Compare any total in a SQL result with the engine's canonical figure for the date; flag mismatches.
const CANON: [string, RegExp][] = [["visitors", /visit|attend/i], ["registrations", /registr/i], ["confirmed", /confirm/i], ["identified", /identif|people|person/i], ["spend_inr", /spend|cost_total|budget_used/i]];
export const toNum = (v: any): number | null => typeof v === "number" ? v : typeof v === "string" && /^-?\d{1,3}(,\d{2,3})*(\.\d+)?$|^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v.replace(/,/g, "")) : null;
// Which canonical attendance number a column like "day2_only_walk_ins" refers to (undefined if unclear).
function segmentValue(att: any, label: string, rowCols: string) {
  const l = label.toLowerCase().replace(/[\s-]+/g, "_");
  const seg = /both|all_days|two_days|2_days/.test(l) ? "both_days" : /day_?1|first_day|day_one/.test(l) && /only|exclusive|just/.test(l + rowCols) ? "day1_only"
    : /day_?2|second_day|day_two/.test(l) && /only|exclusive|just/.test(l + rowCols) ? "day2_only" : null;
  const field = /walk/.test(l) ? "walk_in" : /regist/.test(l) ? "registered" : "total";
  if (seg && att.visitor_segments?.[seg]) return att.visitor_segments[seg][field];
  if (!seg) {
    // a one-row result whose other columns name the segment, e.g. {day2_only, registered, walk_ins}
    const rc = rowCols.toLowerCase();
    const rs = /both/.test(rc) ? "both_days" : /day_?1.*only|only.*day_?1/.test(rc) ? "day1_only" : /day_?2.*only|only.*day_?2/.test(rc) ? "day2_only" : null;
    if (rs && /^(walk|regist)/.test(l)) return att.visitor_segments?.[rs]?.[field];
    if (/walk/.test(l) && !rs) return att.walk_in_visitors_total_unique;
  }
  return undefined;
}
export async function crossCheck(res: any, asOf: string, sql = "") {
  // SQL is not date-aware: a total is consistent if it matches the canonical figure on the selected date OR at the final date
  const canonOf = async (d: string) => { const f = (await getSnapshot(d)).funnel_totals; return { visitors: f.visitors, registrations: f.registered, confirmed: f.confirmed, identified: f.identified, spend_inr: f.spend_inr } as Record<string, number>; };
  const day = svc.clampDay(asOf);
  const canonical = await canonOf(asOf), finalC = await canonOf("2025-04-20");
  const filtered = /\b(where|having|group\s+by|join)\b/i.test(sql);
  const usesVisits = /v_visits_external/i.test(sql);
  const bySegment = /campaign_id|owner_id|first_touch|campaign_name|owner_name/i.test(sql);
  let att: any = null;
  if (usesVisits) { const { ix } = await svc.context("2025-04-20"); att = attendanceByDay(ix, "2025-04-20"); }
  const partition = new Set<number>();
  if (att) {
    for (const v of Object.values(att.visitor_segments || {}) as any[]) [v.total, v.registered, v.walk_in].forEach((x) => partition.add(x));
    for (const d of att.days) [d.unique_visitors, d.first_time_visitors, d.returning_from_earlier_day, d.walk_ins_seen_this_day].forEach((x) => partition.add(x));
    [att.total_unique_visitors, att.walk_in_visitors_total_unique, att.visited_on_all_days, att.visited_on_exactly_one_day, att.total_unique_visitors - att.walk_in_visitors_total_unique].forEach((x) => x !== null && partition.add(x));
  }
  const mismatches: any[] = [];
  const rows: any[] = res.rows || [];
  rows.slice(0, 20).forEach((row, i) => {
    const rowLabel = Object.values(row).filter((v) => typeof v === "string" && toNum(v) === null).join(" ");
    for (const [col, raw] of Object.entries(row)) {
      const v = toNum(raw); if (v === null) continue;
      if (/day_ist|date|_id$|^id$|avg|rate|pct|share|ratio/i.test(col)) continue;
      const hit = CANON.find(([, re]) => re.test(col));
      // (a) no subset can exceed the total
      if (hit && v > Math.max(canonical[hit[0]], finalC[hit[0]]))
        mismatches.push({ row: i, column: col, query_value: v, canonical: hit[0], canonical_value: day === "2025-04-20" ? finalC[hit[0]] : canonical[hit[0]], why: "a subset cannot exceed the total" });
      // (b) an unfiltered one-row total must equal the canonical total
      else if (hit && !filtered && rows.length === 1 && v !== canonical[hit[0]] && v !== finalC[hit[0]])
        mismatches.push({ row: i, column: col, query_value: v, canonical: hit[0], canonical_value: day === "2025-04-20" ? finalC[hit[0]] : canonical[hit[0]], why: "unfiltered total differs" });
      // (c) attendance subsets (only / both days / walk-ins) must match the canonical partition
      else if (att && !bySegment && /only|both|walk|single|exclusive|registered/i.test(col + " " + rowLabel)) {
        const expect = segmentValue(att, `${col} ${rowLabel}`, `${Object.keys(row).join(" ")}`);
        if (expect === undefined ? !partition.has(v) : v !== expect)
          mismatches.push({ row: i, column: col, query_value: v, canonical: "attendance_segments", canonical_value: att.segments_line, expected: expect, why: "attendance subset does not match the canonical partition" });
      }
    }
  });
  return { ...res, canonical_totals: { as_of: day, ...canonical }, canonical_totals_final: { as_of: "2025-04-20", ...finalC },
    ...(att ? { canonical_attendance: { segments_line: att.segments_line, answer_line: att.answer_line, rule: "day1-only + day2-only + both days = total unique; registered + walk-ins = total unique" } } : {}),
    cross_check: { mismatches,
      rule: mismatches.length ? "MISMATCH: a figure in this query contradicts the engine's canonical figures. Do not present it as fact; report the canonical figure and flag the discrepancy (likely a missing filter or a different definition)." : "No figure contradicts the canonical figures." } };
}

async function runTool(name: string, args: any, ctx: { as_of: string }, drafts: TaskDraft[]): Promise<any> {
  const asOf = args?.as_of || ctx.as_of;
  switch (name) {
    case "get_snapshot": return getSnapshot(asOf, Array.isArray(args?.exclude_campaign_ids) ? args.exclude_campaign_ids : []);
    case "engagement_vs_showup": {
      const { ix, asOf: d } = await svc.context(asOf);
      const r = engagementVsShowup(ix, d, String(args?.event_type || "nurture_email_sent"), args?.campaign_id || undefined);
      const fmtB = (b: any) => ({ n: b.n, visited: b.visited, show_up_pct: b.show_up_rate === null ? null : r1(b.show_up_rate * 100) });
      return { ...r, exposed: fmtB(r.exposed), not_exposed: fmtB(r.not_exposed), difference_pts: r.difference_pts === null ? null : r1(r.difference_pts) };
    }
    case "simulate_plan": return simulate(args);
    case "get_overview": return forModel(await svc.overview(asOf));
    case "get_channel_metrics": return forModel(await svc.channelTable(asOf, args?.campaign_id));
    case "get_owner_metrics": return forModel(await svc.ownerTable(asOf));
    case "get_signals": return forModel(await svc.signals(asOf, !!args?.only_alerts));
    case "get_timeseries": {
      const s = await svc.timeseries({ start: args?.start, end: args?.end || ctx.as_of, interval: args?.interval, campaign_id: args?.campaign_id });
      return forModel(s.length > 120 ? s.filter((_, i) => i % Math.ceil(s.length / 120) === 0) : s);
    }
    case "list_tasks": return svc.listTasks({ status: args?.status, owner_name: args?.owner_name });
    case "list_campaigns": return svc.listCampaigns();
    case "recent_changes": return svc.auditLog(Math.min(Number(args?.limit) || 20, 50));
    case "get_attendance": { const { ix, asOf: d } = await svc.context(asOf); return attendanceByDay(ix, d); }
    case "run_readonly_sql": return crossCheck(forModel(await svc.readonlySql(args?.sql)), asOf, String(args?.sql || ""));
    case "get_data_dictionary": return { fields: fieldGuide, not_in_dataset: DATA_SCOPE.missing.map(([m]) => m), rules: (await svc.dataHealth()).rules };
    case "draft_task": {
      const d: TaskDraft = { title: String(args?.title || "").slice(0, 200), description: String(args?.description || ""), owner_name: args?.owner_name || null,
        due_date: /^\d{4}-\d{2}-\d{2}$/.test(args?.due_date || "") ? args.due_date : null, priority: ["low", "medium", "high"].includes(args?.priority) ? args.priority : "medium",
        campaign_id: args?.campaign_id || null, bet: args?.bet || null, metric: args?.metric || null, rationale: String(args?.rationale || "") };
      if (d.title.length < 3) throw new Error("A task needs a title");
      drafts.push(d);
      return { drafted: true, saved: false, note: "Shown to the user with Confirm / Discard buttons. Nothing is saved until they confirm." };
    }
    default: throw new Error(`Unknown tool ${name}`);
  }
}

const dedupe = (d: TaskDraft[]) => d.filter((x, i) => d.findIndex((y) => y.title === x.title) === i);
const summarize = (v: any) => { const s = JSON.stringify(v); return s.length > 140 ? s.slice(0, 140) + "…" : s; };
const inrS = (v: number | null) => (v === null || v === undefined ? "—" : "₹" + Math.round(v).toLocaleString("en-IN"));

// Deterministic answer when Gemini cannot finish: the key figures for the date, clearly labelled, never a bare timeout.
// Deterministic answer when Gemini can't give a verified one: the tools' figures in plain sentences, only what relates to the question.
const human = (k: string) => k.replace(/_inr$/, "").replace(/_pct$/, " %").replace(/_/g, " ").trim();
const nf = (v: any) => { const n = toNum(v); return n === null ? String(v) : n.toLocaleString("en-IN"); };
async function fallbackAnswer(reason: string, gathered: { name: string; args?: any; result: any }[], ctx: { as_of: string }, question = "") {
  const verification = /verif/.test(reason);
  const lines = [verification ? "I couldn't verify the model's wording against this turn's data, so here are the figures the tools returned:" : `Gemini didn't give an answer in time (${reason}), so here are the figures from the engine:`];
  const ql = question.toLowerCase();
  let snap = gathered.find((g) => g.name === "get_snapshot")?.result;
  const subject = (snap || (snap = await getSnapshot(ctx.as_of).catch(() => null)))?.campaigns?.find((c: any) => ql.includes(String(c.campaign).toLowerCase()) || ql.includes(String(c.campaign).toLowerCase().split(" ")[0]));
  const seen = new Set<string>();
  for (const g of gathered) {
    const k = g.name + JSON.stringify(g.args || {}); if (seen.has(k)) continue; seen.add(k);
    const r = g.result;
    if (g.name === "run_readonly_sql") {
      const rows: any[] = r.rows || [];
      const sentence = (row: any) => Object.entries(row).map(([c, v]) => (toNum(v) !== null ? `${nf(v)} ${human(c)}` : `${human(c)} ${v}`)).join("; ");
      if (!rows.length) lines.push("- The query returned no rows.");
      else if (rows.length === 1) lines.push(`- ${subject ? subject.campaign + ": " : ""}${sentence(rows[0])}.`);
      else rows.slice(0, 8).forEach((row) => lines.push(`- ${sentence(row)}.`));
      if (r.cross_check?.mismatches?.length) lines.push(`- Note: this conflicts with the engine's canonical figures (${r.cross_check.mismatches.map((m: any) => `${human(m.column)} ${nf(m.query_value)} vs ${typeof m.canonical_value === "number" ? nf(m.canonical_value) : m.canonical_value}`).join("; ")}); the engine's figure is the correct one.`);
    } else if (g.name === "get_attendance") { lines.push(`- ${r.answer_line}.`); if (r.segments_line && /only|both|walk|regist/i.test(ql)) lines.push(`- ${r.segments_line}.`); }
    else if (g.name === "engagement_vs_showup") lines.push(`- ${human(r.event_type)}: ${r.exposed.show_up_pct}% show-up (n=${nf(r.exposed.n)}) vs ${r.not_exposed.show_up_pct}% (n=${nf(r.not_exposed.n)}); not randomised, no holdout, so no causal claim.`);
    else if (g.name === "simulate_plan") lines.push(`- 2027 plan what-if: Base ${nf(r.before.base.unique_visitors)} → ${nf(r.after.base.unique_visitors)}, Stretch ${nf(r.before.stretch.unique_visitors)} → ${nf(r.after.stretch.unique_visitors)} visitors${r.budget_neutral ? "; budget-neutral, so the ₹150 gate doesn't apply" : ""}.`);
  }
  const usedOther = lines.length > 1;
  if (snap && (!usedOther || gathered.some((g) => g.name === "get_snapshot"))) {
    let camp = snap.campaigns.filter((c: any) => ql.includes(String(c.campaign).toLowerCase()) || ql.includes(String(c.channel || "").toLowerCase()));
    if (!camp.length && /\b(channels?|campaigns?)\b/.test(ql)) camp = snap.campaigns;
    let own = snap.owners.filter((o: any) => ql.includes(String(o.owner).toLowerCase()) || ql.includes(String(o.owner).toLowerCase().split(" ")[0]));
    if (!own.length && /\bowners?\b/.test(ql)) own = snap.owners;
    for (const c of camp) lines.push(`- ${c.campaign}: ${inrS(c.spend_inr)} spend, ${nf(c.registered)} registered, ${nf(c.confirmed)} confirmed, ${nf(c.visitors)} visitors${c.show_up_pct !== null ? `, ${c.show_up_pct}% show-up, ${inrS(c.cost_per_visitor_inr)}/visitor` : ""}.`);
    for (const o of own) lines.push(`- ${o.owner}: ${inrS(o.spend_inr)} spend, ${nf(o.confirmed)} confirmed (${inrS(o.cost_per_confirmed_inr)}/confirmed)${o.cost_per_visitor_inr !== null ? `, ${inrS(o.cost_per_visitor_inr)}/visitor` : ""}.`);
    if (!camp.length && !own.length && !usedOther) {
      const f = snap.funnel_totals;
      lines.push(`- As of ${snap.as_of}: spend ${inrS(f.spend_inr)}, ${nf(f.registered)} registered, ${nf(f.confirmed)} confirmed, ${nf(f.visitors)} visitors${f.show_up_pct !== null ? `, show-up ${f.show_up_pct}%` : ""}.`);
    }
  }
  const tools = [...new Set(gathered.map((g) => g.name))];
  lines.push(`Ask again for a full explanation. (source: ${tools.length ? tools.join(", ") : "get_snapshot"}, as of ${ctx.as_of})`);
  return lines.join("\n");
}

// ---------------- Answer validation (server-side, after every turn) ----------------
const TOOL_NAMES = TOOL_DECLARATIONS.map((t) => t.name);
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";
/** True if the text states a figure: ₹ amounts, percentages, decimals, grouped numbers or counts ≥ 10 (years, dates and ids ignored). */
export function hasFigures(t: string) {
  const s = t
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ")
    .replace(new RegExp(`\\b\\d{1,2}(st|nd|rd|th)?\\s+${MONTH}\\b`, "gi"), " ")
    .replace(new RegExp(`\\b${MONTH}\\s+\\d{1,2}\\b`, "gi"), " ")
    .replace(/\b(19|20)\d{2}\b/g, " ")
    .replace(/\b[A-Z]{1,2}\d{1,3}\b/g, " ")
    .replace(/\b(day|turn|step|round|test|question|option|bet|wave|week|tier|top|phase)\s*\d+\b/gi, " ")
    .replace(/T\s?[−-]\s?\d+/g, " ");
  return /₹\s?\d|\d\s?%|\d\.\d|\b\d{1,3}(,\d{2,3})+\b|\b\d{2,}\b/.test(s);
}
// Counterfactual = a hypothetical PAST outcome. "without / excluding / except / minus X" next to a metric is an exclusion filter.
const STRONG_CF = /\b(would (we |it |they |you )?(have|’ve|'ve)\b|if (we|they|you) had (never|not)\b|had (we|they) (not|never)\b|if (we|they|you) hadn['’]t\b|what would (have )?happen(ed)? if\b|if (we|they) had(n['’]t)? (run|spent|used|launched|done)\b)/i;
const EXCLUSION = /\b(without|excluding|exclude|except|minus|leaving out|leave out|other than|apart from|ex\.)\s+(the\s+)?[\w₹-]/i;
const METRIC = /\b(cost|₹|rate|per (visitor|lead|registration|confirmed)|show-?up|spend|cpv|cpl|figure|average|total|intent)\b|₹/i;
export type QKind = "counterfactual" | "exclusion" | "unsure" | "plain";
export function classifyQuestion(q: string): QKind {
  if (STRONG_CF.test(q)) return "counterfactual";
  if (EXCLUSION.test(q) && METRIC.test(q)) return "exclusion";
  if (EXCLUSION.test(q) || /\bif we (never|didn['’]t|stopped|dropped|cut)\b/i.test(q)) return "unsure";
  return "plain";
}
export const isCounterfactual = (q: string) => classifyQuestion(q) === "counterfactual";
const EXCLUSION_NOTE = "\n\nSERVER NOTE: \"without / excluding / except X\" in this question is an EXCLUSION FILTER on a metric, not a counterfactual. Call get_snapshot with exclude_campaign_ids for X and report the recomputed metric. Do NOT use the counterfactual / upper-bound template.";
const UNSURE_NOTE = "\n\nSERVER NOTE: decide from the wording. If it asks what WOULD HAVE happened in 2025 without a channel, use the counterfactual policy (N first-touch-attributed visitors is an upper bound; true loss 0–N). If it asks for a metric with a campaign left out, it is an exclusion filter: call get_snapshot with exclude_campaign_ids.";
const COUNTERFACTUAL_NOTE = "\n\nSERVER NOTE: this is a COUNTERFACTUAL question, so the causal policy applies. Call get_snapshot, then LEAD with \"<Channel> has N first-touch-attributed visitors; with no holdout in 2025, the true loss is somewhere between 0 and N, because some would likely have come via other channels.\" N is an upper bound, never the loss. Then suggest a 2027 geo holdout.";

/** Every number written in the text, with thousands separators (Indian or Western) removed. */
export const numbersIn = (t: string) => new Set([...t.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => Number(m[0].replace(/,/g, ""))).filter((n) => !Number.isNaN(n)));
type Problem = { kind: "no_tools" | "bad_source" | "counterfactual" | "gate" | "total_mismatch" | "unsupported_figure" | "owner_pairing" | "incomplete"; detail: string; values?: number[]; sentences?: string[] };

// ---- owner ↔ campaign pairings stated in an answer must match the data ----
export type Ownership = { owners: { name: string; first: string; campaigns: { id: string; name: string; aliases: string[] }[] }[]; campaigns: { id: string; name: string; aliases: string[] }[] };
const ALIAS: Record<string, string[]> = { C01: ["ambassador"], C02: ["paid social"], C03: ["creator"], C04: ["college partnership", "partnerships"], C05: ["referral"], C06: ["organic"], C07: ["community"] };
export async function loadOwnership(): Promise<Ownership> {
  const camps = (await svc.listCampaigns()) as any[];
  const campaigns = camps.map((c) => ({ id: c.campaign_id, name: c.campaign_name, owner: c.owner_name, aliases: [c.campaign_name.toLowerCase(), c.campaign_id.toLowerCase(), ...(ALIAS[c.campaign_id] || [])] }));
  const names = [...new Set(campaigns.map((c) => c.owner))];
  return { campaigns, owners: names.map((n) => ({ name: n, first: n.split(" ")[0], campaigns: campaigns.filter((c) => c.owner === n) })) };
}
const sentencesOf = (t: string) => t.split("\n").flatMap((l) => l.split(/(?<=[.;!?])\s+/)).map((x) => x.trim()).filter(Boolean);
/** Sentences that pair an owner with a campaign wrongly ("X owns Y" when they don't, or "Y is not part of X's portfolio" when it is). */
export function ownershipErrors(text: string, own: Ownership) {
  const bad: string[] = [];
  const mentions = (seg: string, c: { aliases: string[] }) => c.aliases.some((a) => new RegExp(`\\b${a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(seg));
  for (const sen of sentencesOf(text)) {
    const owners = own.owners.filter((o) => new RegExp(`\\b(${o.name}|${o.first})\\b`, "i").test(sen));
    if (!owners.length) continue;
    const camps = own.campaigns.filter((c) => mentions(sen, c));
    if (!camps.length) continue;
    const negative = /\b(not|n['’]t|no longer|isn['’]t|aren['’]t|doesn['’]t|never|outside)\b[^.]{0,60}\b(part of|own|owned|manag|portfolio|responsib|run|his|her|their)|\b(not|isn['’]t)\s+(one of\s+)?(his|her|their|arjun|nisha|meera|dev)/i.test(sen);
    const claim = /\b(own|owns|owned|manag|portfolio|responsib|runs|run by|led by|under)\b/i.test(sen);
    for (const o of owners) {
      for (const c of camps) {
        const truly = o.campaigns.some((x) => x.id === c.id);
        // with several owners named in one sentence, only judge explicit negations, and positive claims of a single-owner sentence
        if (negative && truly && owners.length === 1) bad.push(sen);
        else if (!negative && claim && !truly && owners.length === 1 && own.campaigns.filter((x) => mentions(sen, x)).every((x) => !o.campaigns.some((y) => y.id === x.id))) bad.push(sen);
      }
      // "Nisha Rao (Creator Partners, Community Groups)" — every campaign inside the owner's parenthesis must be theirs
      const par = sen.match(new RegExp(`\\b(?:${o.name}|${o.first})\\s*\\(([^)]*)\\)`, "i"));
      if (par) for (const c of own.campaigns) if (mentions(par[1], c) && !o.campaigns.some((x) => x.id === c.id)) bad.push(sen);
    }
  }
  return [...new Set(bad)];
}

// ₹ amounts written in text, with k / L / lakh / cr suffixes expanded ("₹15k" → 15000, "₹3.0L" → 300000).
export function rupeesIn(t: string) {
  const out: number[] = [];
  for (const m of t.matchAll(/₹\s?(\d[\d,]*(?:\.\d+)?)\s*(k|K|L|lakh|lakhs|cr|crore)?\b/g)) {
    const n = Number(m[1].replace(/,/g, "")); const u = (m[2] || "").toLowerCase();
    out.push(Math.round(n * (u === "k" ? 1e3 : u.startsWith("l") ? 1e5 : u.startsWith("cr") ? 1e7 : 1)));
  }
  return out;
}
// every number present in tool results (numbers, numeric strings, numbers inside text fields)
function toolNumbers(gathered: { result: any }[], question: string) {
  const set = new Set<number>([150, 200, 110, 134, 300000, 100000, 25000, 10000, 15000, 0, ...rupeesIn(question), ...numbersIn(question)]);
  const walk = (v: any) => {
    if (v === null || v === undefined) return;
    if (typeof v === "number") { set.add(v); set.add(Math.round(v)); return; }
    if (typeof v === "string") { const n = toNum(v); if (n !== null) { set.add(n); set.add(Math.round(n)); } else numbersIn(v).forEach((x) => { set.add(x); set.add(Math.round(x)); }); return; }
    if (Array.isArray(v)) return v.forEach(walk);
    if (typeof v === "object") Object.values(v).forEach(walk);
  };
  gathered.forEach((g) => walk(g.result));
  return set;
}
// people counts written in text: a number ≥ 100 followed within a few words by a people noun ("1,850 unique visitors")
export function countsIn(t: string) {
  return [...t.matchAll(/(?<![₹\d.,])(\d{1,3}(?:,\d{2,3})+|\d{3,})(?![\d.%])\s+(?:\w+\s+){0,2}?(visitors?|registrations?|registrants?|confirmed|people|identified|leads?|admissions?|entries|walk-ins?)\b/gi)]
    .map((m) => Number(m[1].replace(/,/g, ""))).filter((n) => n >= 100);
}
/** People counts in the answer that are neither in the tool results nor a sum/difference of two supported counts in the same answer. */
function unsupportedCounts(text: string, nums: Set<number>) {
  const near = (v: number) => nums.has(v);
  const all = [...new Set(countsIn(text))];
  const supported = [...new Set([...all.filter(near), ...numbersIn(text)].filter(near))];
  const derived = (v: number) => supported.some((a) => supported.some((b) => a - b === v)); // differences only: "2,050 − 165"
  return all.filter((v) => !near(v) && !derived(v));
}
/** ₹ figures in the answer that are neither in this turn's tool results nor a sum/difference of two of them (±1 for rounding). */
function unsupportedRupees(text: string, nums: Set<number>) {
  const near = (v: number) => nums.has(v) || nums.has(v - 1) || nums.has(v + 1);
  const all = [...new Set(rupeesIn(text))];
  const supported = all.filter(near);
  // a difference or sum of two supported ₹ figures stated in the same answer is fine ("₹39 cheaper: ₹69 vs ₹108")
  const derived = (v: number) => supported.some((a) => supported.some((b) => Math.abs(Math.abs(a - b) - v) <= 1 || Math.abs(a + b - v) <= 1));
  return all.filter((v) => !near(v) && !derived(v));
}
// Parts of a multi-part question that the answer does not address (named owners/campaigns missing, a requested figure missing, an ownership list missing).
export function missingParts(question: string, answer: string, own?: Ownership): string[] {
  const parts = question.split(/\?|;|,?\s+\band\b\s+(?=(?:what|how|which|who|when|did|does|do|is|was|are|were|her|his|its|their|then|also)\b)/i).map((x) => x.trim()).filter((x) => x.length > 8);
  if (parts.length < 2) return [];
  const a = answer.toLowerCase();
  const miss: string[] = [];
  for (const part of parts) {
    const pl = part.toLowerCase();
    const reasons: string[] = [];
    if (own) {
      for (const o of own.owners) if (new RegExp(`\\b(${o.name}|${o.first})\\b`, "i").test(part) && !new RegExp(`\\b(${o.name}|${o.first}|she|he|her|his)\\b`, "i").test(answer)) reasons.push(`no mention of ${o.name}`);
      const ownQ = /\b(own|owns|owned|manage|manages|responsible)\b/i.test(part) && /\b(which|what)\b[^?]*\b(campaigns?|channels?)\b/i.test(part);
      if (ownQ) {
        const o = own.owners.find((x) => new RegExp(`\\b(${x.name}|${x.first})\\b`, "i").test(question));
        if (o && !o.campaigns.every((c) => a.includes(c.name.toLowerCase()) || a.includes(c.id.toLowerCase()))) reasons.push(`does not list all campaigns ${o.name} owns`);
      }
    }
    if (/\b(how many|how much|cost|rate|₹|spend|per visitor|show-?up|number of|percentage|share)\b/i.test(pl) && !hasFigures(answer)) reasons.push("no figure given");
    if (reasons.length) miss.push(`"${part}": ${reasons.join(", ")}`);
  }
  return miss;
}

function validate(text: string, question: string, called: Set<string>, gathered: { name: string; result: any }[], own?: Ownership): Problem[] {
  const out: Problem[] = [];
  const mp = missingParts(question, text, own);
  if (mp.length) out.push({ kind: "incomplete", detail: `parts not answered: ${mp.join("; ")}` });
  if (own) { const ob = ownershipErrors(text, own); if (ob.length) out.push({ kind: "owner_pairing", detail: `owner–campaign pairing contradicts the data: ${ob.map((x) => `"${x.slice(0, 90)}"`).join("; ")}`, sentences: ob }); }
  if (hasFigures(text) && called.size === 0) out.push({ kind: "no_tools", detail: "figures stated without any tool call in this turn" });
  for (const m of text.matchAll(/sources?\s*:\s*([^)\n]*)/gi)) {
    const named = TOOL_NAMES.filter((n) => new RegExp(`\\b${n}\\b`).test(m[1]));
    const bad = named.filter((n) => !called.has(n));
    if (bad.length) out.push({ kind: "bad_source", detail: `cites ${bad.join(", ")} which was not called in this turn` });
  }
  if (called.size > 0) {
    const tn = toolNumbers(gathered, question);
    const bad = unsupportedRupees(text, tn);
    if (bad.length) out.push({ kind: "unsupported_figure", detail: `₹ figure(s) not in this turn's tool results: ${bad.map((b) => "₹" + b.toLocaleString("en-IN")).join(", ")}`, values: bad });
    const badC = unsupportedCounts(text, tn);
    if (badC.length) out.push({ kind: "unsupported_figure", detail: `count(s) not in this turn's tool results: ${badC.map((b) => b.toLocaleString("en-IN")).join(", ")}`, values: badC.map((v) => -v) });
  }
  if (isCounterfactual(question) && !/upper bound|between 0 and|\b0\s*(–|-|to)\s*[\d,]+|not a causal|isn['’]t a causal|cannot (say|know) how many|true (loss|effect) is unknown/i.test(text))
    out.push({ kind: "counterfactual", detail: "counterfactual answered as fact" });
  const sim = gathered.filter((g) => g.name === "simulate_plan" && g.result?.budget_neutral);
  if (sim.length && (/(exceed|fail|above|over|breach|violat|beyond)[^.]{0,60}(gate|₹\s?150)|(gate|₹\s?150)[^.]{0,40}(exceed|fail|not met|breach)|(marginal|incremental)[^.]{0,25}cost[^.]{0,30}₹\s?\d/i.test(text)) && !/gate (does ?n['’]?o?t|doesn['’]t|is not|isn['’]t) appl/i.test(text))
    out.push({ kind: "gate", detail: "applied the ₹150 gate to a budget-neutral move" });
  for (const g of gathered.filter((x) => x.name === "run_readonly_sql" && x.result?.cross_check?.mismatches?.length)) {
    for (const mm of g.result.cross_check.mismatches) {
      const nums = numbersIn(text);
      const canonNums: number[] = typeof mm.canonical_value === "number" ? [mm.canonical_value] : [...numbersIn(String(mm.canonical_value))];
      const statesWrong = nums.has(Number(mm.query_value));
      const flagged = /discrepan|differ|mismatch|doesn['’]t match|does not match|inconsistent/i.test(text);
      if ((statesWrong && !flagged) || !canonNums.some((c) => nums.has(c)))
        out.push({ kind: "total_mismatch", detail: `SQL figure ${mm.query_value} (${mm.column}) contradicts canonical ${typeof mm.canonical_value === "number" ? mm.canonical_value : "attendance segments"}` });
    }
  }
  return out;
}
const CORRECTION: Record<Problem["kind"], string> = {
  no_tools: "Your previous draft stated figures without calling a tool in this turn. Call the right tool now and answer ONLY from its result.",
  bad_source: "Your previous draft cited a tool you did not call. Call the tools you need now and cite only those.",
  counterfactual: "Your previous draft stated a counterfactual as fact. Follow the counterfactual policy exactly: N first-touch-attributed visitors is an UPPER BOUND; the true loss is between 0 and N; no holdout in 2025; suggest a 2027 geo holdout.",
  gate: "Your previous draft applied the ₹150 gate to a budget-neutral move. Incremental spend is ₹0, so the gate does not apply: report net visitors gained and the new average ₹/visitor, and say the gate doesn't apply.",
  total_mismatch: "Your previous draft presented a SQL total that contradicts the engine's canonical figure. Report the canonical figure and flag the discrepancy.",
  incomplete: "Your previous draft did not answer every part of the question. Answer each part in order, using tools for every figure.",
  owner_pairing: "Your previous draft paired an owner with a campaign incorrectly. Owner ↔ campaign facts come only from campaigns_owned in get_snapshot's owner rows. When a campaign is excluded, say it was excluded from the figure, not that the owner doesn't own it.",
  unsupported_figure: "Your previous draft stated a ₹ figure that is not in the tool results (you computed it yourself). Quote only figures that the tools returned; if a figure you want isn't there, say so or call a tool that returns it.",
};
// last resort for a stray computed figure: drop the sentences/bullets that contain it, keep the rest of a grounded answer
function stripUnsupported(text: string, values: number[]) {
  const hit = (seg: string) => rupeesIn(seg).some((v) => values.includes(v)) || countsIn(seg).some((v) => values.includes(-v));
  const lines = text.split("\n").map((line) => (hit(line) ? line.split(/(?<=[.;])\s+/).filter((x) => !hit(x)).join(" ") : line)).filter((l) => l.trim() && !/^[-*•]\s*$/.test(l.trim()));
  return lines.join("\n") + "\n(One figure that wasn't in the tool results was removed.)";
}

// deterministic answers used when a regenerated answer still fails validation
async function counterfactualFallback(question: string, ctx: { as_of: string }) {
  const snap = await getSnapshot(ctx.as_of);
  const ql = question.toLowerCase();
  const c = snap.campaigns.find((x: any) => ql.includes(String(x.campaign).toLowerCase()) || ql.includes(String(x.channel || "").toLowerCase()) || ql.includes(String(x.campaign).toLowerCase().split(" ")[0]));
  if (!c) return `This is a counterfactual, and 2025 had no holdout, so the data cannot say what would have happened. For any channel, its first-touch-attributed visitors are only an upper bound on the loss; the true effect is between 0 and that number. A 2027 geo holdout (randomly keeping the channel out of some colleges/areas) would measure it. (source: get_snapshot, as of ${snap.as_of})`;
  const n = c.visitors.toLocaleString("en-IN");
  return `${c.campaign} has ${n} first-touch-attributed visitors; with no holdout in 2025, the true loss is somewhere between 0 and ${n}, because some would likely have come via other channels.\n- ${n} is an upper bound, not a causal estimate (spend ₹${c.spend_inr.toLocaleString("en-IN")}, ${c.confirmed} confirmed).\n- To measure it, run a 2027 geo holdout: randomly keep ${c.campaign} out of some colleges/areas and compare visitors per college. (source: get_snapshot, as of ${snap.as_of})`;
}
function gateFallback(sim: any) {
  const b = sim.before, a = sim.after, mv = (sim.moves_applied || []).map((m: any) => `₹${Number(m.amount_inr).toLocaleString("en-IN")} from ${m.from_campaign_id} to ${m.to_campaign_id}`).join(", ");
  return `Moving ${mv || "budget"} is budget-neutral (₹0 incremental spend), so the ₹150 spend gate doesn't apply — judge it by net visitors.\n- Base ${b.base.unique_visitors.toLocaleString("en-IN")} → ${a.base.unique_visitors.toLocaleString("en-IN")} (${sim.net_visitors_gained.base >= 0 ? "+" : ""}${sim.net_visitors_gained.base}); Stretch ${b.stretch.unique_visitors.toLocaleString("en-IN")} → ${a.stretch.unique_visitors.toLocaleString("en-IN")} (${sim.net_visitors_gained.stretch >= 0 ? "+" : ""}${sim.net_visitors_gained.stretch}).\n- Average ₹/visitor (Base, marketing): ₹${b.base.cost_per_visitor_marketing_inr} → ₹${a.base.cost_per_visitor_marketing_inr}. (source: simulate_plan)`;
}

export async function chat(history: ChatTurn[], message: string, ctx: { as_of: string; page: string }, onEvent?: (e: CopilotEvent) => void) {
  const key = process.env.GEMINI_API_KEY;
  const drafts: TaskDraft[] = []; const trace: ToolTrace[] = [];
  const emit = (e: CopilotEvent) => { try { onEvent?.(e); } catch {} };
  if (!key) return { text: "The Copilot isn't connected yet: add GEMINI_API_KEY in the deployment settings (Vercel → Settings → Environment Variables) and redeploy. Everything else in the app works without it.", drafts, trace, model: null };
  const base: any[] = history.slice(-10).map((t) => ({ role: t.role, parts: [{ text: t.text }] }));
  base.push({ role: "user", parts: [{ text: message }] });
  const started = Date.now();
  const elapsed = () => Date.now() - started;
  const BUDGET_MS = budget(), FALLBACK_AT = 0.8 * BUDGET_MS; // past 80%: no more tools, answer from what was gathered
  const gathered: { name: string; args: any; result: any }[] = [];
  const attempts: { model: string; status: string; ms: number }[] = []; // diagnostics: every Gemini call
  const qkind = classifyQuestion(message);
  const counterfactual = qkind === "counterfactual";

  const body = (spec: ModelSpec, c: any[], mode: "AUTO" | "ANY" | "NONE", extra: string) => ({
    systemInstruction: { parts: [{ text: systemPrompt(ctx) + extra + (mode === "NONE" ? "\n\nANSWER NOW from the tool results above; do not call tools. If something you needed is missing, say what is missing." : "") }] },
    contents: c,
    tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
    toolConfig: { functionCallingConfig: { mode } },
    generationConfig: { temperature: 0.2, ...(spec.thinking ? { thinkingConfig: { thinkingLevel: spec.thinking } } : {}) },
  });
  const call = async (spec: ModelSpec, c: any[], mode: "AUTO" | "ANY" | "NONE", extra: string, hardStop: number) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const remaining = hardStop - elapsed();
      if (remaining < 2500) throw new Busy("time budget used");
      const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), Math.min(PER_CALL_MS, remaining - 500));
      let res: Response; const c0 = Date.now();
      const note = (st: string) => attempts.push({ model: spec.id, status: st, ms: Date.now() - c0 });
      try { res = await fetch(`${API(spec.id)}?key=${encodeURIComponent(key)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body(spec, c, mode, extra)), signal: ac.signal }); }
      catch (e: any) { clearTimeout(timer); note(e?.name === "AbortError" ? "timeout" : "network"); if (e?.name === "AbortError") throw new Busy(`${spec.id} timed out`); throw new Busy(`${spec.id} network error`); }
      clearTimeout(timer);
      if (res.ok) { const j = await res.json(); note("200"); return j; }
      const t = await res.text(); note(`${res.status} ${t.slice(0, 80)}`);
      if (res.status === 400 && spec.thinking && /thinking/i.test(t)) { spec.thinking = spec.thinking === "minimal" ? "low" : null; attempt--; continue; } // level not supported → step up / drop
      if (res.status === 429) {
        // free-tier quotas: a daily cap means skip this model for a while; a per-minute cap means wait the server's retryDelay once
        const delay = parseRetryDelay(t) ?? 2000;
        if (/per ?day|PerDay|daily/i.test(t) || delay >= 60000) { exhausted.set(spec.id, Date.now() + Math.min(delay, 3 * 3600e3)); throw new Busy(`${spec.id} quota (retry in ${Math.round(delay / 1000)} s)`); }
        const room = hardStop - elapsed() - 4000;
        if (attempt === 0 && delay <= room) { emit({ type: "status", text: `Gemini rate limit — retrying in ${Math.ceil(delay / 1000)} s…` }); await sleep(delay + 200); continue; }
        throw new Busy(`${spec.id} 429`);
      }
      if (RETRYABLE.has(res.status)) { if (attempt === 0) { emit({ type: "status", text: `Gemini busy (${res.status}) — retrying…` }); await sleep(800); continue; } throw new Busy(`${spec.id} ${res.status}`); }
      if (res.status === 404) throw new Busy(`${spec.id} not available`);
      if (res.status === 400 && /API key/i.test(t)) throw new Error("Gemini rejected the API key — check GEMINI_API_KEY in the deployment settings.");
      throw new Error(`Gemini API ${res.status}: ${t.slice(0, 200)}`);
    }
    throw new Busy(spec.id);
  };
  const textOf = (content: any) => content.parts.filter((p: any) => typeof p.text === "string" && !p.thought).map((p: any) => p.text).join("").trim();
  // a new model (or a regeneration) gets this turn's gathered results as text; thought signatures are model-specific
  const handoff = () => {
    const c = base.map((x) => ({ ...x, parts: [...x.parts] }));
    if (gathered.length) c[c.length - 1].parts.push({ text: `\n\n[Tool results already gathered this turn — use them, do not re-request]\n${JSON.stringify(gathered.map((g) => ({ tool: g.name, args: g.args, result: g.result })))}` });
    return c;
  };
  const busy: string[] = [];
  const runModels = async (forceTools: boolean, extra: string): Promise<{ text: string; model: string; rounds: number } | null> => {
    let rounds = 0;
    for (const spec of MODELS().filter((m) => (exhausted.get(m.id) || 0) < Date.now())) {
      const contents = handoff();
      let firstRound = true;
      try {
        while (true) {
          const late = elapsed() > FALLBACK_AT;
          const mustAnswer = rounds >= MAX_TOOL_ROUNDS || late;
          const mode = mustAnswer ? "NONE" : forceTools && firstRound ? "ANY" : "AUTO";
          const j = await call(spec, contents, mode, extra, late ? BUDGET_MS + 6000 : BUDGET_MS);
          firstRound = false;
          const content = j.candidates?.[0]?.content;
          if (!content?.parts?.length) { if (mustAnswer) throw new Busy("empty answer"); return { text: "I couldn't produce an answer for that — please rephrase.", model: spec.id, rounds }; }
          const calls = content.parts.filter((p: any) => p.functionCall);
          if (!calls.length || mustAnswer) return { text: textOf(content) || "(no answer)", model: spec.id, rounds };
          rounds++;
          contents.push(content); // keep the model turn verbatim (thought signatures)
          const responses = await Promise.all(calls.map(async (p: any) => {
            const { name, args } = p.functionCall;
            emit({ type: "tool", name, label: TOOL_LABEL[name] || `Running ${name}…` });
            const t0 = Date.now();
            try {
              const out = await runTool(name, args || {}, ctx, drafts);
              trace.push({ name, args, ok: true, summary: summarize(out), ms: Date.now() - t0 });
              gathered.push({ name, args, result: out });
              return { functionResponse: { name, response: { result: out } } };
            } catch (e: any) {
              trace.push({ name, args, ok: false, summary: e.message, ms: Date.now() - t0 });
              return { functionResponse: { name, response: { error: e.message } } };
            }
          }));
          contents.push({ role: "user", parts: responses });
          emit({ type: "status", text: "Writing the answer…" });
        }
      } catch (e: any) {
        if (!(e instanceof Busy)) throw e;
        busy.push(e.message);
        if (elapsed() > BUDGET_MS) break;
        emit({ type: "status", text: "Switching to a backup model…" });
      }
    }
    return null;
  };

  emit({ type: "status", text: "Thinking…" });
  const baseExtra = qkind === "counterfactual" ? COUNTERFACTUAL_NOTE : qkind === "exclusion" ? EXCLUSION_NOTE : qkind === "unsure" ? UNSURE_NOTE : "";
  const regenerated: string[] = [];
  let out = await runModels(false, baseExtra);
  let problems: Problem[] = [];
  const own = await loadOwnership().catch(() => undefined);
  for (let pass = 0; out; pass++) {
    const called = new Set(trace.filter((t) => t.ok).map((t) => t.name));
    problems = validate(out.text, message, called, gathered, own);
    if (!problems.length) return { text: out.text, drafts: dedupe(drafts), trace, model: out.model, ms: elapsed(), rounds: out.rounds, attempts, regenerated };
    if (pass >= 1) break; // regeneration also failed → deterministic fallback
    regenerated.push(...problems.map((p) => `${p.kind}: ${p.detail}`));
    emit({ type: "status", text: "Re-checking the answer against live data…" });
    const force = problems.some((p) => p.kind === "no_tools" || p.kind === "bad_source");
    const ownLine = own && problems.some((p) => p.kind === "owner_pairing") ? " Ownership in the data: " + own.owners.map((o) => `${o.name} owns ${o.campaigns.map((c) => c.name).join(" and ")}`).join("; ") + "." : "";
    out = await runModels(force, baseExtra + "\n\nCORRECTION: " + [...new Set(problems.map((p) => CORRECTION[p.kind]))].join(" ") + ownLine);
  }
  // a grounded answer whose only fault is a self-computed ₹ figure: remove that figure rather than discard the answer
  if (out && problems.length && problems.every((p) => p.kind === "unsupported_figure" || p.kind === "owner_pairing" || p.kind === "incomplete")) {
    // soft or strippable problems after one regeneration: keep the grounded answer (never swap in a template)
    const vals = problems.flatMap((p) => p.values || []);
    const badS = new Set(problems.flatMap((p) => p.sentences || []));
    let t = out.text;
    if (badS.size) { t = t.split("\n").map((line) => line.split(/(?<=[.;!?])\s+/).filter((x) => !badS.has(x.trim())).join(" ")).filter((l) => l.trim() && !/^[-*•]\s*$/.test(l.trim())).join("\n") + "\n(A statement about campaign ownership that didn't match the data was removed.)"; }
    if (vals.length) t = stripUnsupported(t, vals);
    return { text: t, drafts: dedupe(drafts), trace, model: out.model, ms: elapsed(), rounds: out.rounds, attempts, regenerated, stripped: { values: vals, sentences: [...badS] } };
  }
  // deterministic fallback: never return an ungrounded or policy-breaking answer
  let text: string;
  const sim = gathered.find((g) => g.name === "simulate_plan" && g.result?.budget_neutral)?.result;
  if (problems.some((p) => p.kind === "counterfactual") || (!out && counterfactual)) text = await counterfactualFallback(message, ctx);
  else if (problems.some((p) => p.kind === "gate") && sim) text = gateFallback(sim);
  else {
    const reason = !out ? (busy.some((b) => /time|timed/.test(b)) ? "time limit" : "Gemini overloaded") : "verification";
    text = await fallbackAnswer(reason, gathered, ctx, message);
  }
  return { text, drafts: dedupe(drafts), trace, model: out?.model ?? null, busy, fallback: true, ms: elapsed(), attempts, regenerated, unresolved: problems.map((p) => p.kind) };
}

// exported for tests
export { runTool };
