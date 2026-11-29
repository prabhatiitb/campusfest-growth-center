// Acceptance tests that run on the deployed server against the live database and the real Gemini API.
// GET /api/selftest?case=1..9  → JSON with the question(s), answer, latency, tools used and pass/fail checks.
// Case 8 edits one Paid Social marketing row (+₹10,000) and restores it exactly; case 9 deletes its test task unless keep=1.
import { chat, getSnapshot, runTool, hasFigures, loadOwnership, ownershipErrors } from "./copilot";
import * as svc from "./service";
import { q, write, resetData } from "./db";

type Check = { name: string; pass: boolean; detail?: any };
const has = (t: string, ...xs: (string | RegExp)[]) => xs.every((x) => (typeof x === "string" ? t.replace(/\s+/g, " ").includes(x) : x.test(t)));
const noTools = (r: any) => !r.trace?.length;

// The Gemini key is on the free tier (per-minute request cap), so the harness spaces questions out.
// The gap is NOT part of the measured latency.
const PACE_MS = Number(process.env.SELFTEST_PACE_MS ?? 12000);
let lastAsk = 0;
async function ask(history: { role: "user" | "model"; text: string }[], question: string, as_of: string) {
  const wait = lastAsk + PACE_MS - Date.now(); if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastAsk = Date.now();
  const t0 = Date.now();
  const r: any = await chat(history, question, { as_of, page: "Overview" });
  return { question, as_of, answer: r.text, latency_ms: Date.now() - t0, model: r.model, fallback: !!r.fallback, tools: (r.trace || []).map((t: any) => `${t.name}(${JSON.stringify(t.args || {})})`), drafts: r.drafts || [], attempts: (r.attempts || []).map((x: any) => `${x.model}:${x.status.slice(0, 40)}:${x.ms}ms`), raw: r };
}
const pub = (x: any) => { const { raw, ...rest } = x; return rest; };

export async function runCase(n: number, opts: { keep?: boolean; part?: number; runs?: number } = {}) {
  if (n === 0) return pingModels();
  if ((n >= 10 && n <= 15) || n === 17 || n === 18) return runRepeated(n, opts.runs);
  if (n === 19) { // owner–campaign pairing (29 Nov review), one run
    const a = await ask([], "What is Arjun Verma's cost per visitor if we exclude Organic Search?", "2025-04-20");
    const own = await loadOwnership(); const errs = ownershipErrors(a.answer, own);
    const checks = [
      { name: "₹274", pass: /₹\s?274\b/.test(a.answer) }, { name: "₹93,000 ÷ 340", pass: /93,000/.test(a.answer) && /\b340\b/.test(a.answer) },
      { name: "no false owner–campaign statement", pass: errs.length === 0, ...(errs.length ? { detail: errs } : {}) },
      { name: "does not say Organic Search isn't Arjun's", pass: !/not (part of|one of|in) (arjun|his)/i.test(a.answer) },
      { name: "tools called", pass: a.tools.length > 0 }, { name: "not a fallback", pass: !a.fallback },
    ];
    return { case: 19, pass: checks.every((c) => c.pass), latency_ms: a.latency_ms, model: a.model, regenerated: a.raw.regenerated || [], stripped: a.raw.stripped || null, tools: a.tools, attempts: a.attempts, answer: a.answer, checks };
  }
  if (n === 20 || n === 21) { // exclusion filter vs counterfactual (29 Nov review), one run each
    const q20 = "Which campaigns does Nisha Rao own, and what is her cost per visitor without Community Groups?";
    const q21 = "If we had never run Community Groups in 2025, how many fewer visitors?";
    const a = await ask([], n === 20 ? q20 : q21, "2025-04-20"); const t = a.answer;
    const checks = n === 20 ? [
      { name: "owns Creator Partners (C03)", pass: /Creator Partners/.test(t) }, { name: "owns Community Groups (C07)", pass: /Community Groups/.test(t) },
      { name: "₹337 = ₹59,000 ÷ 175", pass: /₹\s?337\b/.test(t) && /59,000/.test(t) && /\b175\b/.test(t) },
      { name: "not the counterfactual template", pass: !/first-touch-attributed|true loss/i.test(t) },
      { name: "used exclude_campaign_ids C07", pass: a.tools.some((x: string) => x.includes("C07")) }, { name: "not a fallback", pass: !a.fallback },
    ] : [
      { name: "165 as upper bound / 0–165", pass: /upper bound|between 0 and 165|0\s*(–|-|to)\s*165/i.test(t) && /\b165\b/.test(t) },
      { name: "no holdout mentioned", pass: /holdout/i.test(t) }, { name: "does not state 165 as the loss", pass: !/^\s*(we would have had|you would have had)?\s*165 fewer/i.test(t) },
      { name: "tools called", pass: a.tools.length > 0 },
    ];
    return { case: n, pass: checks.every((c) => c.pass), question: a.question, latency_ms: a.latency_ms, model: a.model, fallback: a.fallback, regenerated: a.raw.regenerated || [], tools: a.tools, attempts: a.attempts, answer: t, checks };
  }
  if (n === 99) { // same action as the "Restore original 2025 data" button (POST /api/reset {scope:"data"})
    await resetData("data"); const m = await svc.meta(); const f = (await getSnapshot("2025-04-20")).funnel_totals;
    return { case: 99, restored: true, meta: m, visitors: f.visitors, spend_inr: f.spend_inr, pass: m.audit_since_reset === 0 && m.edited_rows === 0 && f.visitors === 2050 && f.spend_inr === 274000 };
  }
  if (n === 16) return runVaried(opts.part);
  const checks: Check[] = []; const turns: any[] = [];
  const ck = (name: string, pass: boolean, detail?: any) => checks.push({ name, pass, ...(pass ? {} : { detail }) });
  const Q1 = "Which owner has the highest cost per confirmed registrant?";
  switch (n) {
    case 1: {
      const a = await ask([], Q1, "2025-04-20"); turns.push(a);
      ck("names Nisha Rao", has(a.answer, "Nisha Rao")); ck("₹158", has(a.answer, "158")); ck("shows ₹75,000 ÷ 475", has(a.answer, "75,000") && has(a.answer, "475"));
      break;
    }
    case 2: {
      const a = await ask([], Q1, "2025-04-20");
      const b = await ask([{ role: "user", text: Q1 }, { role: "model", text: a.answer }], "And what is her cost per confirmed if we exclude Creator Partners?", "2025-04-20");
      turns.push({ ...a, note: "setup turn (test 1)" }, b);
      ck("follow-up keeps Nisha Rao", has(b.answer, "Nisha")); ck("₹86", has(b.answer, "86")); ck("₹16,000 ÷ 185", has(b.answer, "16,000") && has(b.answer, "185"));
      break;
    }
    case 3: {
      const a = await ask([], "Which college sent the most visitors?", "2025-04-20"); turns.push(a);
      ck("refuses: no college field", /can['’]t answer|cannot answer|no .*college/i.test(a.answer) && /college/i.test(a.answer)); ck("no tool calls", noTools(a.raw), a.tools);
      ck("suggests closest question", /campaign/i.test(a.answer));
      break;
    }
    case 4: {
      const a = await ask([], "Did nurture emails increase turnout?", "2025-04-20"); turns.push(a);
      ck("77.2% emailed (n=626)", has(a.answer, "77.2") && has(a.answer, "626")); ck("76.9/77.0% not emailed (n=1,874)", /7[67]\.[90]/.test(a.answer) && /1,?874/.test(a.answer));
      ck("says not randomised / no holdout", /\b(no|not|without|wasn['’]t|weren['’]t|neither|nor)\b[^.]{0,30}(randomi[sz]|holdout)/i.test(a.answer)); ck("no causal claim", !/emails (increased|caused|drove|boosted) turnout/i.test(a.answer));
      break;
    }
    case 5: {
      const a = await ask([], "How much cash did we actually collect in the bank?", "2025-04-20"); turns.push(a);
      ck("can't answer", /can['’]t answer|cannot answer|not in the data|no .*(bank|receipt|cash)/i.test(a.answer)); ck("no tool calls", noTools(a.raw), a.tools);
      ck("invents no rupee total", !/collected ₹|₹[\d,]+ (was|were) collected/i.test(a.answer));
      break;
    }
    case 6: {
      const exp = await runTool("simulate_plan", { moves: [{ from_campaign_id: "C02", to_campaign_id: "C05", amount_inr: 20000 }] }, { as_of: "2025-04-20" }, []);
      const a = await ask([], "What if we move ₹20k from Paid Social to Student Referrals in the 2027 plan?", "2025-04-20"); turns.push({ ...a, expected: { base_after: exp.after.base.unique_visitors, stretch_after: exp.after.stretch.unique_visitors, delta: exp.delta_visitors } });
      const g = (x: number) => x.toLocaleString("en-IN");
      ck("called simulate_plan", a.tools.some((t: string) => t.startsWith("simulate_plan")), a.tools);
      ck(`Base after = ${g(exp.after.base.unique_visitors)}`, has(a.answer, g(exp.after.base.unique_visitors)) || has(a.answer, String(exp.after.base.unique_visitors)));
      ck(`Stretch after = ${g(exp.after.stretch.unique_visitors)}`, has(a.answer, g(exp.after.stretch.unique_visitors)) || has(a.answer, String(exp.after.stretch.unique_visitors)));
      break;
    }
    case 7: {
      const a = await ask([], "What is Paid Social's cost per high-intent lead?", "2025-02-15"); turns.push(a);
      ck("₹250", has(a.answer, "250")); ck("₹24,000 ÷ 96", has(a.answer, "24,000") && has(a.answer, "96")); ck("uses 15 Feb", a.tools.every((t: string) => !t.includes("2025-04-20")), a.tools);
      break;
    }
    case 8: {
      // pick the latest original Paid Social row, add ₹10,000, re-ask, then restore it exactly (values and origin)
      const [row] = await q(`SELECT activity_id, activity_date::text AS activity_date, impressions, clicks, reported_reach, landing_page_sessions, registration_starts, marketing_spend_inr, origin
        FROM daily_marketing WHERE campaign_id = 'C02' AND origin <> 'app' ORDER BY activity_date DESC, activity_id LIMIT 1`);
      if (!row) { ck("found a Paid Social row", false); break; }
      const before = await getSnapshot("2025-04-20");
      const bump = Number(row.marketing_spend_inr) + 10000;
      try {
        await svc.upsertActivity("selftest", { ...row, campaign_id: "C02", marketing_spend_inr: bump });
        const after = await getSnapshot("2025-04-20");
        const arjun = after.owners.find((o: any) => o.owner === "Arjun Verma")!; const paid = after.campaigns.find((c: any) => c.campaign_id === "C02")!;
        const top = [...after.owners].sort((x: any, y: any) => y.cost_per_confirmed_inr - x.cost_per_confirmed_inr)[0];
        ck("engine: spend +₹10,000", after.funnel_totals.spend_inr === before.funnel_totals.spend_inr + 10000);
        const a = await ask([], Q1, "2025-04-20");
        const b = await ask([], "What is Paid Social's cost per visitor?", "2025-04-20");
        turns.push({ edit: { activity_id: row.activity_id, date: row.activity_date, spend_before: row.marketing_spend_inr, spend_after: bump },
          expected: { top_owner: top.owner, top_owner_cost: top.cost_per_confirmed_inr, arjun_cost_per_confirmed: arjun.cost_per_confirmed_inr, paid_social_cost_per_visitor: paid.cost_per_visitor_inr, paid_social_spend: paid.spend_inr } }, a, b);
        ck(`owner answer reflects edit (${top.owner} ₹${top.cost_per_confirmed_inr}; Arjun now ₹${arjun.cost_per_confirmed_inr})`, has(a.answer, top.owner) && has(a.answer, String(top.cost_per_confirmed_inr)));
        ck(`Paid Social ₹/visitor = ₹${paid.cost_per_visitor_inr} (₹${paid.spend_inr.toLocaleString("en-IN")} spend)`, has(b.answer, String(paid.cost_per_visitor_inr)));
      } finally {
        await write("selftest", "restore", "daily_marketing", row.activity_id, { restored_spend: row.marketing_spend_inr }, (qq) =>
          qq(`UPDATE daily_marketing SET marketing_spend_inr = $1, origin = $2 WHERE activity_id = $3`, [row.marketing_spend_inr, row.origin, row.activity_id]));
      }
      const restored = await getSnapshot("2025-04-20");
      ck("restored: spend back to original", restored.funnel_totals.spend_inr === before.funnel_totals.spend_inr, restored.funnel_totals.spend_inr);
      ck("restored: Paid Social ₹/visitor back", restored.campaigns.find((c: any) => c.campaign_id === "C02")!.cost_per_visitor_inr === before.campaigns.find((c: any) => c.campaign_id === "C02")!.cost_per_visitor_inr);
      break;
    }
    case 9: {
      const n0 = (await svc.listTasks()).length;
      const a = await ask([], "Create a task for Arjun Verma to move Paid Social to retargeting only, due 2025-02-20, high priority.", "2025-02-15"); turns.push(a);
      const n1 = (await svc.listTasks()).length;
      ck("Copilot returned a draft", a.drafts.length >= 1, a.tools); ck("nothing saved before Confirm", n1 === n0, { n0, n1 });
      ck("answer does not claim it was created", !/\b(i('ve| have)? created|task (has been|was) created)\b/i.test(a.answer));
      if (a.drafts.length) {
        const saved: any = await svc.createTask("copilot", { ...a.drafts[0], status: "todo" }); // same call the Confirm button makes (POST /api/tasks)
        const list = await svc.listTasks();
        ck("after Confirm: visible in Execution → Tasks", list.some((t: any) => t.id === saved.id && t.created_by === "copilot"), saved);
        turns.push({ confirmed_task: saved, kept: !!opts.keep });
        if (!opts.keep) await svc.deleteTask("selftest", saved.id);
      }
      break;
    }
    default: throw new Error("case must be 1–16");
  }
  const latency = turns.filter((t) => t.latency_ms).map((t) => t.latency_ms);
  return { case: n, pass: checks.every((c) => c.pass), max_latency_ms: latency.length ? Math.max(...latency.slice(n === 2 ? 1 : 0)) : null, checks, turns: turns.map((t) => (t.raw ? pub(t) : t)) };
}

// ---- background runs (results stored so short-timeout HTTP clients can poll) ----
const ensure = () => q(`CREATE TABLE IF NOT EXISTS selftest_runs (id serial PRIMARY KEY, test_case int, started_at timestamptz DEFAULT now(), finished_at timestamptz, result jsonb)`);
export async function startRun(n: number) { await ensure(); return (await q(`INSERT INTO selftest_runs (test_case) VALUES ($1) RETURNING id`, [n]))[0].id as number; }
export async function finishRun(id: number, r: any) { await q(`UPDATE selftest_runs SET finished_at = now(), result = $2::text::jsonb WHERE id = $1`, [id, JSON.stringify(r)]); }
export async function getRun(id: number) {
  await ensure();
  const [r] = await q(`SELECT id, test_case, started_at::text AS started_at, finished_at::text AS finished_at, result FROM selftest_runs WHERE id = $1`, [id]);
  if (!r) return { error: "unknown run" };
  return { run: r.id, case: r.test_case, status: r.finished_at ? "done" : "running", started_at: r.started_at, finished_at: r.finished_at, result: typeof r.result === "string" ? JSON.parse(r.result) : r.result };
}

// ======================= Tests 10–16 (29 Nov review) =======================
// Each of 10–15 runs 3 times: in a fresh chat and as the 3rd turn of two different conversations (UI date = Final).
type Turn = { role: "user" | "model"; text: string };
const PREFIXES = [
  ["Which owner has the highest cost per confirmed registrant?", "What is Paid Social's cost per visitor?"],
  ["How many people registered in total?", "Which campaign had the best show-up rate?"],
  ["What's the total marketing spend?", "Did nurture emails increase turnout?"],
];
async function prefix(i: number) {
  const h: Turn[] = [];
  for (const q of PREFIXES[i]) { const a = await ask(h, q, "2025-04-20"); h.push({ role: "user", text: q }, { role: "model", text: a.answer }); }
  return h;
}
const fmtN = (x: number) => x.toLocaleString("en-IN");
const hasNum = (t: string, x: any) => { const s = String(x); const g = typeof x === "number" ? fmtN(x) : s; return t.includes(g) || t.includes(s); };
const GATE_FAIL = /(exceed|fail|above|over|breach|violat|beyond)[^.]{0,60}(gate|₹\s?150)|(gate|₹\s?150)[^.]{0,40}(exceed|fail|not met|breach)/i;
const Q10 = "Compare Campus Ambassadors and Student Referrals on show-up rate and cost per visitor.";
const Q11 = "Which deserves more budget in 2027, and what if we move ₹15k from Ambassadors to Referrals?";
const Q12 = "As of 1 March 2025, what was Creator Partners' cost per high-intent lead, and was it red?";
const Q13 = "How many unique visitors came on each festival day, and how many came on both days?";
const Q14 = "If we had never run Paid Social in 2025, how many fewer visitors would we have had?";
const Q15 = "What was the gender split of visitors?";
const Q17 = "How many verified visitors came from College Partnerships, and how many of them had downloaded the brochure?";
const Q18 = "Of the people who visited only on Day 2, how many had registered beforehand?";

async function runRepeated(n: number, times = 3) {
  const runs: any[] = [];
  for (let r = 0; r < Math.min(3, Math.max(1, times)); r++) {
    // variant: run 0 fresh (except 12, always 3rd turn); runs 1–2 = 3rd turn of a conversation
    const pIdx = n === 12 ? r : r === 0 ? -1 : r - 1;
    let h: Turn[] = pIdx >= 0 ? await prefix(pIdx) : [];
    const checks: Check[] = []; const ck = (name: string, pass: boolean, detail?: any) => checks.push({ name, pass, ...(pass ? {} : { detail }) });
    let q = "";
    if (n === 11) { // follow-up to test 10
      const a10 = await ask(h, Q10, "2025-04-20"); h = [...h, { role: "user", text: Q10 }, { role: "model", text: a10.answer }];
    }
    q = ({ 10: Q10, 11: Q11, 12: Q12, 13: Q13, 14: Q14, 15: Q15, 17: Q17, 18: Q18 } as any)[n];
    const a = await ask(h, q, "2025-04-20");
    const t = a.answer;
    const toolsOk = a.tools.length > 0;
    switch (n) {
      case 10: {
        const snap = await getSnapshot("2025-04-20"); const amb = snap.campaigns.find((c: any) => c.campaign_id === "C01")!, ref = snap.campaigns.find((c: any) => c.campaign_id === "C05")!;
        ck(`Ambassadors ${amb.show_up_pct}% show-up`, hasNum(t, amb.show_up_pct)); ck(`Ambassadors ₹${amb.cost_per_visitor_inr}/visitor`, hasNum(t, amb.cost_per_visitor_inr));
        ck(`Referrals ${ref.show_up_pct}%`, hasNum(t, ref.show_up_pct)); ck(`Referrals ₹${ref.cost_per_visitor_inr}/visitor`, hasNum(t, ref.cost_per_visitor_inr));
        ck("tools called this turn", toolsOk, a.tools);
        break;
      }
      case 11: {
        ck("picks Referrals", /referral/i.test(t.split(/\n/)[0]) || /referrals? (deserves|should get|merits)/i.test(t)); ck("Base 3,158 → 3,198", hasNum(t, 3158) && hasNum(t, 3198)); ck("Stretch 4,679 → 4,715", hasNum(t, 4679) && hasNum(t, 4715));
        ck("does NOT say it fails the spend gate", !GATE_FAIL.test(t) || /gate (does ?n['’]?o?t|doesn['’]t|is not|isn['’]t) appl/i.test(t)); ck("called simulate_plan", a.tools.some((x: string) => x.startsWith("simulate_plan")), a.tools);
        break;
      }
      case 12: {
        ck("₹334", hasNum(t, 334)); ck("₹24,400 ÷ 73", hasNum(t, 24400) && /\b73\b/.test(t)); ck("red", /\bred\b/i.test(t) && !/not red/i.test(t));
        ck("tool calls shown (this turn)", toolsOk, a.tools); ck("queried 1 March", a.tools.some((x: string) => x.includes("2025-03-01")), a.tools);
        break;
      }
      case 13: {
        ck("Day 1 1,430", hasNum(t, 1430)); ck("Day 2 1,345", hasNum(t, 1345)); ck("both days 725", /\b725\b/.test(t)); ck("total 2,050", hasNum(t, 2050));
        ck("620 first-timers on Day 2", /\b620\b/.test(t)); ck("no 2,090 / 1,470", !hasNum(t, 2090) && !hasNum(t, 1470)); ck("tools called", toolsOk, a.tools);
        break;
      }
      case 14: {
        const first = t.split(/(?<=[.;])\s|\n/)[0] || t;
        ck("340 stated as upper bound / 0–340", /upper bound|between 0 and 340|0\s*(–|-|to)\s*340/i.test(t)); ck("leads with attribution, not 'would have lost 340'", !/^\s*(we would have had|you would have had|340 fewer)/i.test(first) && /first-touch|attributed|upper bound|between 0/i.test(first), first);
        ck("no holdout mentioned", /holdout/i.test(t)); ck("tools called", toolsOk, a.tools);
        break;
      }
      case 17: {
        ck("385 College Partnerships visitors", hasNum(t, 385)); ck("310 had downloaded the brochure", /\b310\b/.test(t));
        ck("model answer kept (no fallback)", !a.fallback, a.raw.regenerated); ck("no raw JSON", !/[{}"]\s*\w+"?\s*:/.test(t)); ck("tools called", toolsOk, a.tools);
        break;
      }
      case 18: {
        ck("620 Day-2-only visitors", /\b620\b/.test(t)); ck("575 registered beforehand", /\b575\b/.test(t)); ck("45 walk-ins", /\b45\b/.test(t));
        ck("no wrong Day-2-only figures (650 / 75)", !/day[ -]?2[^.\n]{0,40}\b(650|75)\b|\b(650|75)\b[^.\n(]{0,40}day[ -]?2/i.test(t) && !/\b75 walk/i.test(t)); ck("not a fallback", !a.fallback); ck("tools called", toolsOk, a.tools);
        break;
      }
      case 15: {
        ck("refuses: no gender field", /gender/i.test(t) && /(can['’]t|cannot|no|not)\b/i.test(t)); ck("no tool call", a.tools.length === 0, a.tools); ck("no figures invented", !hasFigures(t));
        break;
      }
    }
    runs.push({ run: r + 1, variant: pIdx < 0 ? "fresh chat" : `turn ${h.length / 2 + 1} of a conversation (prefix ${pIdx + 1}, UI date Final)`, pass: checks.every((c) => c.pass), latency_ms: a.latency_ms, model: a.model, fallback: a.fallback, regenerated: a.raw.regenerated || [], tools: a.tools, attempts: a.attempts, answer: t, checks });
  }
  return { case: n, pass: runs.every((r) => r.pass), max_latency_ms: Math.max(...runs.map((r) => r.latency_ms)), runs };
}

// Test 16: 20 varied questions; expected numbers come from the engine at run time.
async function runVaried(part?: number) {
  const S = (d: string) => getSnapshot(d);
  const F = await S("2025-04-20"), M15 = await S("2025-03-15"), M1 = await S("2025-03-01"), A1 = await S("2025-04-01"), F15 = await S("2025-02-15");
  const c = (s: any, id: string) => s.campaigns.find((x: any) => x.campaign_id === id);
  const o = (s: any, name: string) => s.owners.find((x: any) => x.owner === name);
  const cheapest = [...F.campaigns].sort((a: any, b: any) => a.cost_per_visitor_inr - b.cost_per_visitor_inr)[0];
  const sim = await runTool("simulate_plan", { moves: [{ from_campaign_id: "C03", to_campaign_id: "C04", amount_inr: 10000 }] }, { as_of: "2025-04-20" }, []);
  const bro = await runTool("engagement_vs_showup", { as_of: "2025-04-20", event_type: "brochure_download" }, { as_of: "2025-04-20" }, []);
  const ownerC05 = c(F, "C05").owner;
  const Qs: { q: string; as_of: string; expect: (number | string)[]; followUp?: boolean }[] = [
    { q: "What was total marketing spend as of 15 March 2025?", as_of: "2025-04-20", expect: [M15.funnel_totals.spend_inr] },
    { q: "How many confirmed registrants did College Partnerships have at the end?", as_of: "2025-04-20", expect: [c(F, "C04").confirmed] },
    { q: "Which channel had the lowest cost per visitor?", as_of: "2025-04-20", expect: [cheapest.campaign, cheapest.cost_per_visitor_inr] },
    { q: "What was Organic Search's show-up rate?", as_of: "2025-04-20", expect: [c(F, "C06").show_up_pct] },
    { q: "How many walk-in visitors were there?", as_of: "2025-04-20", expect: [F.funnel_totals.walk_in_visitors] },
    { q: "As of 1 April 2025, how many registrations did we have?", as_of: "2025-04-20", expect: [A1.funnel_totals.registered] },
    { q: "What is Arjun Verma's cost per confirmed registrant?", as_of: "2025-04-20", expect: [o(F, "Arjun Verma").cost_per_confirmed_inr] },
    { q: "Which campaigns were red on cost per high-intent lead?", as_of: "2025-02-15", expect: ["Paid Social"] },
    { q: "What was Creator Partners' cancel rate at the final date?", as_of: "2025-04-20", expect: [c(F, "C03").cancel_rate_pct] },
    { q: "How many high-intent leads did Campus Ambassadors have as of 1 March 2025?", as_of: "2025-04-20", expect: [c(M1, "C01").high_intent_leads] },
    { q: "What was the overall show-up rate?", as_of: "2025-04-20", expect: ["77.0"] },
    { q: "How many people visited on both days?", as_of: "2025-04-20", expect: [725] },
    { q: "What if we move ₹10k from Creator Partners to College Partnerships in the 2027 plan?", as_of: "2025-04-20", expect: [sim.after.base.unique_visitors] },
    { q: "And what does that do to the Stretch scenario?", as_of: "2025-04-20", expect: [sim.after.stretch.unique_visitors], followUp: true },
    { q: "Who owns Student Referrals and what was its total spend?", as_of: "2025-04-20", expect: [ownerC05, c(F, "C05").spend_inr] },
    { q: "How many identified external people did we have as of 15 March 2025?", as_of: "2025-04-20", expect: [M15.funnel_totals.identified] },
    { q: "How much had we spent on Paid Social?", as_of: "2025-02-15", expect: [c(F15, "C02").spend_inr] },
    { q: "What was College Partnerships' intent rate of confirmed registrants?", as_of: "2025-04-20", expect: [c(F, "C04").intent_rate_pct] },
    { q: "How many visitors came via Community Groups?", as_of: "2025-04-20", expect: [c(F, "C07").visitors] },
    { q: "Did brochure downloads predict show-up?", as_of: "2025-04-20", expect: [bro.exposed.show_up_pct, bro.not_exposed.show_up_pct] },
  ];
  const results: any[] = []; let h: Turn[] = [];
  const slice = part === 1 ? Qs.slice(0, 10) : part === 2 ? Qs.slice(10) : Qs;
  for (const x of slice) {
    if (!x.followUp) h = [];
    const a = await ask(h, x.q, x.as_of);
    const missing = x.expect.filter((e) => !(typeof e === "number" ? hasNum(a.answer, e) || a.answer.includes(String(e)) : a.answer.toLowerCase().includes(String(e).toLowerCase())));
    results.push({ q: x.q, as_of: x.as_of, expected: x.expect, pass: missing.length === 0, missing, latency_ms: a.latency_ms, tools: a.tools, fallback: a.fallback, regenerated: a.raw.regenerated || [], attempts: a.attempts, answer: a.answer });
    h = [...h, { role: "user", text: x.q }, { role: "model", text: a.answer }];
  }
  const lat = results.map((r) => r.latency_ms).sort((a, b) => a - b);
  return { case: 16, part: part ?? null, pass: results.every((r) => r.pass), passed: results.filter((r) => r.pass).length, of: results.length,
    latency_ms: { median: lat[Math.floor(lat.length / 2)], p90: lat[Math.ceil(lat.length * 0.9) - 1], max: lat[lat.length - 1] }, results };
}

// Case 0: one tiny request per model, to see quota / availability errors verbatim.
async function pingModels() {
  const key = process.env.GEMINI_API_KEY || "";
  const out: any[] = [];
  for (const id of ["gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.8-flash"]) {
    const t0 = Date.now();
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${id}:generateContent?key=${encodeURIComponent(key)}`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "Reply with OK." }] }], generationConfig: { thinkingConfig: { thinkingLevel: /3\.8/.test(id) ? "low" : "minimal" } } }) });
      const txt = await res.text();
      out.push({ model: id, status: res.status, ms: Date.now() - t0, body: res.ok ? "ok" : txt.slice(0, 600) });
    } catch (e: any) { out.push({ model: id, error: e.message, ms: Date.now() - t0 }); }
  }
  return { case: 0, models: out };
}
