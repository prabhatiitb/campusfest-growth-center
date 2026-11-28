import * as svc from "./service";
import fieldGuide from "../../data/seed/field_guide.json";

// Primary model first, then fallbacks for 429/5xx "high demand" responses.
const MODELS = () => [...new Set([process.env.GEMINI_MODEL || "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite"])];
const RETRYABLE = new Set([429, 500, 502, 503, 504]);
const BUDGET_MS = 50000;   // stay under the 60 s function limit
const PER_CALL_MS = 22000; // one slow model call must not consume the whole budget
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
class Busy extends Error {}
const API = (m: string) => `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`;

export type ChatTurn = { role: "user" | "model"; text: string };
export type TaskDraft = { title: string; description: string; owner_name: string | null; due_date: string | null; priority: string; campaign_id: string | null; bet: string | null; metric: string | null; rationale: string };
export type ToolTrace = { name: string; args: any; ok: boolean; summary: string };

const S = (type: string, description: string, extra: any = {}) => ({ type, description, ...extra });
const DATE = S("STRING", "Snapshot date YYYY-MM-DD between 2025-01-15 and 2025-04-20 (end of day IST). Default: the date selected in the app.");

export const TOOL_DECLARATIONS = [
  { name: "get_overview", description: "Portfolio funnel as of a date: spend, identified external people, high-intent leads, registrations, status counts, verified visitors, walk-ins, rates, unit costs, active target version and progress, projection to event day, count of red/amber signals.",
    parameters: S("OBJECT", "", { properties: { as_of: DATE } }) },
  { name: "get_channel_metrics", description: "Per-campaign metrics as of a date (all 7 campaigns or one): spend, anonymous platform counts, identified, high-intent leads, registrations, status counts, visitors, cost per identified/high-intent lead/registration/confirmed/visitor, conversion rates, intent rate of confirmed, cancel rate, opt-out rate, form completion.",
    parameters: S("OBJECT", "", { properties: { as_of: DATE, campaign_id: S("STRING", "Optional campaign id C01–C07") } }) },
  { name: "get_owner_metrics", description: "Metrics aggregated by campaign owner as of a date.", parameters: S("OBJECT", "", { properties: { as_of: DATE } }) },
  { name: "get_signals", description: "Evaluate every decision threshold (scale/change/stop rules) as of a date. Returns status green/amber/red/insufficient_data/not_measurable with value, sample size and the recommended action.",
    parameters: S("OBJECT", "", { properties: { as_of: DATE, only_alerts: S("BOOLEAN", "Return only red and amber signals") } }) },
  { name: "get_timeseries", description: "Daily or weekly cumulative series between two dates: spend, identified, high-intent leads, registrations, confirmed now, cancelled now, visitors, and per-period increments. Optional single campaign.",
    parameters: S("OBJECT", "", { properties: { start: S("STRING", "YYYY-MM-DD"), end: S("STRING", "YYYY-MM-DD"), interval: S("STRING", "day or week", { enum: ["day", "week"] }), campaign_id: S("STRING", "Optional C01–C07") } }) },
  { name: "simulate_plan", description: "Run the 2027 Mumbai plan model (calibrated on 2025 channel economics). Optionally override budget allocation per campaign id (INR), sponsor money per campaign, or levers. Returns Base and Stretch unique visitors, cost per visitor, capacity ceiling, per-channel results. Use for what-if questions.",
    parameters: S("OBJECT", "", { properties: {
      allocation: S("OBJECT", "Map campaign_id → INR marketing budget, e.g. {\"C02\": 10000, \"C05\": 77000}"),
      sponsor: S("OBJECT", "Map campaign_id → INR sponsor co-funding"),
      levers: S("OBJECT", "Optional: reg_floor, showup_floor, squad_rate, walkin_rate_stretch (0–1)") } }) },
  { name: "list_tasks", description: "List execution tasks (owner, due date, status, linked bet/metric/campaign).", parameters: S("OBJECT", "", { properties: { status: S("STRING", "todo | in_progress | blocked | done"), owner_name: S("STRING", "Owner name") } }) },
  { name: "list_campaigns", description: "Campaign setup: id, name, channel, owner, status, audience, objective, planned dates.", parameters: S("OBJECT", "", { properties: {} }) },
  { name: "recent_changes", description: "Audit log of recent edits made in the app (who changed what, when). Use when asked what changed or why numbers moved.", parameters: S("OBJECT", "", { properties: { limit: S("INTEGER", "Max rows (default 20)") } }) },
  { name: "run_readonly_sql", description: "Run ONE read-only SELECT on the de-duplicated Postgres views for questions the other tools cannot answer. Views: v_daily_marketing(activity_date, campaign_id, impressions, clicks, reported_reach, landing_page_sessions, registration_starts, marketing_spend_inr), v_people_external(person_id, person_name, first_seen_at, first_touch_source, first_campaign_id, owner_id), people(person_type …), v_interactions(person_id, campaign_id, occurred_at, event_type, detail), v_registrations(registration_id, person_id, campaign_id, registered_at), v_registration_history(history_id, registration_id, status, effective_at), registration_status_as_of(ts timestamptz) → (registration_id, person_id, campaign_id, status, effective_at), v_checkins(event_id, person_id, registration_id, occurred_at, result, verification, source), v_verified_admissions (admitted+verified external check-ins), campaigns, targets, tasks, thresholds. Timestamps are timestamptz in IST (+05:30). Always filter people by person_type='external' (or use v_people_external) and count DISTINCT person_id. Max 200 rows.",
    parameters: S("OBJECT", "", { properties: { sql: S("STRING", "A single SELECT or WITH query") }, required: ["sql"] }) },
  { name: "get_data_dictionary", description: "Field guide for every source table and field, plus data-quality rules and what the dataset does NOT contain. Use before saying something is or isn't in the data.", parameters: S("OBJECT", "", { properties: {} }) },
  { name: "draft_task", description: "Draft (NOT create) an execution task for the user to confirm in the UI. Use when the user asks to create/assign/schedule an action. The task is only saved if the user clicks Confirm.",
    parameters: S("OBJECT", "", { properties: {
      title: S("STRING", "Short imperative title"), description: S("STRING", "What to do and the evidence behind it, with numbers"),
      owner_name: S("STRING", "Owner, e.g. the campaign owner"), due_date: S("STRING", "YYYY-MM-DD"), priority: S("STRING", "low | medium | high", { enum: ["low", "medium", "high"] }),
      campaign_id: S("STRING", "Related campaign id"), bet: S("STRING", "Related bet B1–B5 or guardrail"), metric: S("STRING", "Metric to watch"),
      rationale: S("STRING", "One-line why") }, required: ["title", "description"] }) },
];

const NOT_IN_DATA = [
  "bank receipts / cash actually collected / ticket revenue (the attendee dataset has marketing spend only; sponsor values are not proof of bank receipt and are not loaded here)",
  "social-media content metrics (watch time, followers, likes, shares, reel views)",
  "attendee demographics (age, gender, college, year, city/locality)",
  "causal/incremental impact of any campaign (attribution is observational; no holdout existed in 2025)",
  "unique people from platform reach/impressions/clicks/sessions (anonymous counts)",
  "competitor festivals, Mumbai market facts, weather, prices — these were researched for the strategy deck, not stored in app data",
  "ticket prices, on-site spending, satisfaction/NPS, dwell time or exits (only entry scans exist)",
];

export function systemPrompt(ctx: { as_of: string; page: string }) {
  return `You are the Growth Copilot inside "CampusFest Growth Center", the command centre for an attendee-growth campaign.
DATA: the app holds the CampusFest 2025 attendee dataset (fictional; history 15 Jan–20 Apr 2025; event 12–13 Apr 2025, Asia/Kolkata, INR) plus app tables (tasks, thresholds, 2027 plan scenario). Users can EDIT data in the app, so never rely on memory of numbers — always call a tool for every figure you state, in this turn.
The user is viewing the "${ctx.page}" page with the snapshot date ${ctx.as_of}. Use that date unless the user names another. A date means end of that day IST; never use records after it.

DEFINITIONS (already applied inside the tools): duplicates removed by stable IDs; people counted by person_id; only external people count; visitor = external person with ≥1 admitted+verified check-in; walk-ins count as visitors; status = latest version on/before the date; high-intent lead = identified external person (credited to first campaign) who downloaded the brochure or asked a question. Campaigns: C01 Campus Ambassadors, C02 Paid Social, C03 Creator Partners, C04 College Partnerships, C05 Student Referrals, C06 Organic Search, C07 Community Groups.
STRATEGY CONTEXT: 2027 Mumbai plan — Base ≈3,150 and Stretch ≈4,700 unique verified visitors on ₹3L (+₹1L sponsor in Stretch). Bets: B1 College Contingents + Campus Captains, B2 Squad Pass referral loop, B3 sponsor-funded campus activations, B4 show-up engineering, B5 fest-day conversion. Spend gate: ≤₹150 per extra visitor; channel stop line: >₹200 per high-intent lead for 2 weekly reads with ≥50 leads.

HOW TO ANSWER
1. Call tools first; compute only from tool results. For comparisons, rankings or "why" questions, pull channel metrics and/or signals and timeseries. Use run_readonly_sql only when no other tool fits.
2. Lead with the direct answer in 1–2 sentences, then the supporting numbers (cite the tool/table and the date, e.g. "(get_channel_metrics, as of 2025-02-15)"). Keep it under ~180 words unless asked for detail. Use ₹ with Indian digit grouping.
3. Separate EVIDENCE (what the data shows) from ASSUMPTIONS/INTERPRETATION (label them). Correlation is not causation — say so when relevant.
4. Diagnose with funnel logic: which stage moved (identified → high-intent → registered → confirmed → visited), which channel/owner drove it, and over which period.
5. Recommendations: give 1–3 concrete actions tied to the thresholds (scale/change/stop) with the number that triggers them. Offer to create a task. When the user asks to create/assign a task, call draft_task (it does NOT save anything) and tell the user to press Confirm on the card below. Never claim a task was created — only the user's Confirm creates it.
6. Small samples: if a metric has fewer than 50 underlying people/leads, say the sample is too small to call.
7. Before the event date, show-up and cost per visitor do not exist yet — use the intent rate and projection instead and say so.
8. UNSUPPORTED QUESTIONS: if the data cannot answer, say clearly "The data in this app can't answer that" and explain what is missing, then offer the closest supported metric. Never invent numbers, never estimate from general knowledge. Not in the data: ${NOT_IN_DATA.join("; ")}.
9. Follow-ups refer to the earlier conversation; reuse its context (campaign, date, metric) but re-query the numbers.
10. Plain text only, short bullets allowed, no markdown tables, no code blocks unless showing SQL the user asked for.`;
}

async function runTool(name: string, args: any, ctx: { as_of: string }, drafts: TaskDraft[]): Promise<any> {
  const asOf = args?.as_of || ctx.as_of;
  switch (name) {
    case "get_overview": return svc.overview(asOf);
    case "get_channel_metrics": return svc.channelTable(asOf, args?.campaign_id);
    case "get_owner_metrics": return svc.ownerTable(asOf);
    case "get_signals": return svc.signals(asOf, !!args?.only_alerts);
    case "get_timeseries": {
      const s = await svc.timeseries({ start: args?.start, end: args?.end || ctx.as_of, interval: args?.interval, campaign_id: args?.campaign_id });
      return s.length > 120 ? s.filter((_, i) => i % Math.ceil(s.length / 120) === 0) : s;
    }
    case "simulate_plan": { const p = await svc.plan({ allocation: args?.allocation, sponsor: args?.sponsor, levers: args?.levers } as any); return { base: p.base, stretch: p.stretch, baseline_2025: p.baseline_2025, capacity_ceiling: p.capacity_ceiling, over_capacity: p.over_capacity, scenario_used: { allocation: p.scenario.allocation, sponsor: p.scenario.sponsor }, channels: p.channels }; }
    case "list_tasks": return svc.listTasks({ status: args?.status, owner_name: args?.owner_name });
    case "list_campaigns": return svc.listCampaigns();
    case "recent_changes": return svc.auditLog(Math.min(Number(args?.limit) || 20, 50));
    case "run_readonly_sql": return svc.readonlySql(args?.sql);
    case "get_data_dictionary": return { fields: fieldGuide, not_in_dataset: NOT_IN_DATA, rules: (await svc.dataHealth()).rules };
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

const summarize = (v: any) => { const s = JSON.stringify(v); return s.length > 140 ? s.slice(0, 140) + "…" : s; };

export async function chat(history: ChatTurn[], message: string, ctx: { as_of: string; page: string }) {
  const key = process.env.GEMINI_API_KEY;
  const drafts: TaskDraft[] = []; const trace: ToolTrace[] = [];
  if (!key) {
    return { text: "The Copilot isn't connected yet: add GEMINI_API_KEY in the deployment settings (Vercel → Settings → Environment Variables) and redeploy. Everything else in the app works without it.", drafts, trace, model: null };
  }
  const base: any[] = history.slice(-12).map((t) => ({ role: t.role, parts: [{ text: t.text }] }));
  base.push({ role: "user", parts: [{ text: message }] });
  const started = Date.now();
  const elapsed = () => Date.now() - started;
  let lowThinking = true; // Gemini 3.x: keep reasoning short so multi-tool answers fit the serverless time limit
  const body = (c: any[], mustAnswer: boolean) => ({
    systemInstruction: { parts: [{ text: systemPrompt(ctx) + (mustAnswer ? "\n\nTIME LIMIT REACHED: answer now from the tool results you already have; do not call more tools." : "") }] },
    contents: c,
    tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
    toolConfig: { functionCallingConfig: { mode: mustAnswer ? "NONE" : "AUTO" } },
    ...(lowThinking ? { generationConfig: { thinkingConfig: { thinkingLevel: "low" } } } : {}),
  });
  const call = async (model: string, c: any[], mustAnswer: boolean) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const remaining = BUDGET_MS - elapsed();
      if (remaining < 4000) throw new Busy("time budget exhausted");
      const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), Math.min(PER_CALL_MS, remaining - 1500));
      let res: Response;
      try { res = await fetch(`${API(model)}?key=${encodeURIComponent(key)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body(c, mustAnswer)), signal: ac.signal }); }
      catch (e: any) { clearTimeout(timer); if (e?.name === "AbortError") throw new Busy(`${model} timed out`); throw e; }
      clearTimeout(timer);
      if (res.ok) return res.json();
      const t = await res.text();
      if (res.status === 400 && lowThinking && /thinking/i.test(t)) { lowThinking = false; continue; } // model without thinking levels
      if (RETRYABLE.has(res.status)) { if (attempt === 0 && elapsed() < 20000) { await sleep(1000); continue; } throw new Busy(`${model} ${res.status}`); }
      if (res.status === 404) throw new Busy(`${model} not available`); // try the next model
      if (res.status === 400 && /API key/i.test(t)) throw new Error("Gemini rejected the API key — check GEMINI_API_KEY in the deployment settings.");
      throw new Error(`Gemini API ${res.status}: ${t.slice(0, 200)}`);
    }
    throw new Busy(model);
  };
  const busy: string[] = [];
  for (const model of MODELS()) {
    // each model gets a clean run (tool results are cheap to recompute; thought signatures are model-specific)
    const contents = [...base]; drafts.length = 0; trace.length = 0;
    try {
      for (let step = 0; step < 8; step++) {
        const mustAnswer = step >= 5 || elapsed() > 33000;
        const j = await call(model, contents, mustAnswer);
        const content = j.candidates?.[0]?.content;
        if (!content?.parts?.length) return { text: "I couldn't produce an answer for that — please rephrase.", drafts, trace, model };
        const calls = content.parts.filter((p: any) => p.functionCall);
        if (!calls.length) {
          const text = content.parts.filter((p: any) => typeof p.text === "string" && !p.thought).map((p: any) => p.text).join("").trim();
          return { text: text || "(no answer)", drafts, trace, model };
        }
        contents.push(content); // keep the model turn verbatim (includes thought signatures required for multi-step tool use)
        const responses = await Promise.all(calls.map(async (p: any) => {
          const { name, args } = p.functionCall;
          try {
            const out = await runTool(name, args || {}, ctx, drafts);
            trace.push({ name, args, ok: true, summary: summarize(out) });
            return { functionResponse: { name, response: { result: out } } };
          } catch (e: any) {
            trace.push({ name, args, ok: false, summary: e.message });
            return { functionResponse: { name, response: { error: e.message } } };
          }
        }));
        contents.push({ role: "user", parts: responses });
      }
      return { text: "I needed too many steps to answer that. Try a narrower question (one channel or one date).", drafts, trace, model };
    } catch (e: any) {
      if (e instanceof Busy) { busy.push(e.message); if (elapsed() > BUDGET_MS - 6000) break; continue; }
      throw e;
    }
  }
  return { text: busy.some((b) => /time/.test(b))
      ? "That question took longer than the server time limit. Try a narrower question (one channel, one date or one metric) — or ask again; Gemini is sometimes slow under load."
      : "Google's Gemini models are overloaded right now (all fallbacks returned 'high demand'). This is temporary — please try again in a minute. The dashboards and execution manager keep working.", drafts, trace, model: null, busy };
}

// exported for tests
export { runTool };
