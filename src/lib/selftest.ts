// Acceptance tests that run on the deployed server against the live database and the real Gemini API.
// GET /api/selftest?case=1..9  → JSON with the question(s), answer, latency, tools used and pass/fail checks.
// Case 8 edits one Paid Social marketing row (+₹10,000) and restores it exactly; case 9 deletes its test task unless keep=1.
import { chat, getSnapshot, runTool } from "./copilot";
import * as svc from "./service";
import { q, write } from "./db";

type Check = { name: string; pass: boolean; detail?: any };
const has = (t: string, ...xs: (string | RegExp)[]) => xs.every((x) => (typeof x === "string" ? t.replace(/\s+/g, " ").includes(x) : x.test(t)));
const noTools = (r: any) => !r.trace?.length;

async function ask(history: { role: "user" | "model"; text: string }[], question: string, as_of: string) {
  const t0 = Date.now();
  const r: any = await chat(history, question, { as_of, page: "Overview" });
  return { question, as_of, answer: r.text, latency_ms: Date.now() - t0, model: r.model, fallback: !!r.fallback, tools: (r.trace || []).map((t: any) => `${t.name}(${JSON.stringify(t.args || {})})`), drafts: r.drafts || [], attempts: (r.attempts || []).map((x: any) => `${x.model}:${x.status.slice(0, 40)}:${x.ms}ms`), raw: r };
}
const pub = (x: any) => { const { raw, ...rest } = x; return rest; };

export async function runCase(n: number, opts: { keep?: boolean } = {}) {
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
    default: throw new Error("case must be 1–9");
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
