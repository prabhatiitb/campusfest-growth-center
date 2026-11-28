if (!process.env.DATABASE_URL) process.env.PGLITE_MEMORY = "1";
import { runTool, chat } from "../src/lib/copilot";
let fails = 0; const ok = (n: string, c: boolean, x?: any) => { if (!c) fails++; console.log(`${c ? "PASS" : "FAIL"}  ${n}`, c ? "" : x ?? ""); };
(async () => {
  const ctx = { as_of: "2025-02-15" }; const drafts: any[] = [];
  const ch = await runTool("get_channel_metrics", { campaign_id: "C02" }, ctx, drafts);
  ok("channel metrics as-of from ctx (whole ₹)", ch[0].cost_per_high_intent_lead === 250, ch[0]);
  ok("rates sent as % with 1 decimal", typeof ch[0].intent_rate_confirmed_pct === "number" && ch[0].intent_rate_confirmed === undefined, Object.keys(ch[0]));
  // ---- acceptance numbers through get_snapshot ----
  const s1 = await runTool("get_snapshot", { as_of: "2025-04-20" }, ctx, drafts);
  const top = [...s1.owners].sort((a: any, b: any) => b.cost_per_confirmed_inr - a.cost_per_confirmed_inr)[0];
  ok("T1 highest owner ₹/confirmed = Nisha Rao ₹158 (75,000 ÷ 475)", top.owner === "Nisha Rao" && top.cost_per_confirmed_inr === 158 && top.spend_inr === 75000 && top.confirmed === 475, top);
  const s2 = await runTool("get_snapshot", { as_of: "2025-04-20", exclude_campaign_ids: ["C03"] }, ctx, drafts);
  const nisha = s2.owners.find((o: any) => o.owner === "Nisha Rao");
  ok("T2 Nisha excl. Creator Partners = ₹16,000 ÷ 185 = ₹86", nisha.spend_inr === 16000 && nisha.confirmed === 185 && nisha.cost_per_confirmed_inr === 86, nisha);
  ok("show-up = confirmed who visited ÷ confirmed = 77.0%", s1.funnel_totals.show_up_pct === 77 && s1.funnel_totals.confirmed_who_visited === 1925, s1.funnel_totals);
  const e4 = await runTool("engagement_vs_showup", { as_of: "2025-04-20", event_type: "nurture_email_sent" }, ctx, drafts);
  ok("T4 nurture: 77.2% (n=626) vs 76.9% (n=1,874), not randomised", e4.exposed.show_up_pct === 77.2 && e4.exposed.n === 626 && e4.not_exposed.n === 1874 && e4.randomised === false, e4);
  const s7 = await runTool("get_snapshot", { as_of: "2025-02-15" }, ctx, drafts);
  const paid = s7.campaigns.find((c: any) => c.campaign_id === "C02");
  ok("T7 Paid Social ₹/HIL 15 Feb = ₹250 (24,000 ÷ 96)", paid.cost_per_high_intent_lead_inr === 250 && paid.spend_inr === 24000 && paid.high_intent_leads === 96, paid);
  ok("pre-event: show-up null", paid.show_up_pct === null && paid.cost_per_visitor_inr === null);
  const w6 = await runTool("simulate_plan", { moves: [{ from_campaign_id: "C02", to_campaign_id: "C05", amount_inr: 20000 }] }, ctx, drafts);
  ok("T6 what-if move ₹20k C02→C05", w6.before.base.unique_visitors === 3158 && w6.after.base.unique_visitors > 3158 && w6.changed_channels.length === 2, w6);
  ok("stretch all-in includes ₹25k ops ≈ ₹91", w6.before.stretch.cost_per_visitor_all_in_inr === 91 && w6.before.stretch.ops_inr === 25000, w6.before.stretch);
  const sig = await runTool("get_signals", { only_alerts: true }, ctx, drafts);
  ok("signals alerts include Paid Social red", sig.some((s: any) => s.scope_name === "Paid Social" && s.status === "red"));
  const ov = await runTool("get_overview", { as_of: "2025-04-20" }, ctx, drafts);
  ok("overview visitors 2050", ov.funnel.visitors === 2050);
  ok("overview show-up 77.0%", ov.rates.show_up_rate_pct === 77, ov.rates);
  const sql = await runTool("run_readonly_sql", { sql: "SELECT campaign_id, count(DISTINCT person_id) AS n FROM v_verified_admissions GROUP BY 1 ORDER BY 1" }, ctx, drafts);
  ok("readonly SQL works", sql.row_count >= 7, sql);
  for (const bad of ["DELETE FROM tasks", "SELECT 1; DROP TABLE tasks", "SELECT * FROM checkins", "WITH x AS (SELECT 1) UPDATE tasks SET title='x'", "select pg_sleep(10)"]) {
    let threw = false; try { await runTool("run_readonly_sql", { sql: bad }, ctx, drafts); } catch { threw = true; }
    ok(`blocked: ${bad}`, threw);
  }
  const plan = await runTool("simulate_plan", { allocation: { C02: 10000, C05: 77000 } }, ctx, drafts);
  ok("simulate plan returns before/after", plan.after.base.unique_visitors > 3000 && plan.after.stretch.unique_visitors > plan.after.base.unique_visitors, plan);
  const dd = await runTool("get_data_dictionary", {}, ctx, drafts);
  ok("dictionary lists not-in-dataset", dd.not_in_dataset.length > 3 && dd.fields.length > 50);
  const before = (await runTool("list_tasks", {}, ctx, [])).length;
  await runTool("draft_task", { title: "Cut Paid Social to retargeting", description: "₹250 per high-intent lead", owner_name: "Arjun Verma", due_date: "2025-02-17" }, ctx, drafts);
  const tasks = await runTool("list_tasks", {}, ctx, drafts);
  ok("draft_task does NOT save", drafts.length === 1 && tasks.length === before);

  // ---- simulated Gemini: tool call → tool call → final text, with thought signature echo ----
  process.env.GEMINI_API_KEY = "test";
  const sent: any[] = [];
  const script = [
    { parts: [{ functionCall: { name: "get_channel_metrics", args: { as_of: "2025-02-15" } }, thoughtSignature: "sig-1" }] },
    { parts: [{ functionCall: { name: "draft_task", args: { title: "Cut Paid Social to retargeting", description: "Paid Social ₹250 per high-intent lead vs ₹97 Partnerships", owner_name: "Arjun Verma", due_date: "2025-02-17", priority: "high" } } }] },
    { parts: [{ text: "Paid Social is red at ₹250 per high-intent lead. I've drafted a task — press Confirm below." }] },
  ];
  (globalThis as any).fetch = async (_url: string, init: any) => { const body = JSON.parse(init.body); sent.push(body); const c = script[sent.length - 1]; return { ok: true, json: async () => ({ candidates: [{ content: { role: "model", ...c } }] }) }; };
  const r = await chat([{ role: "user", text: "hi" }, { role: "model", text: "hello" }], "Why is Paid Social red? Create a task.", { as_of: "2025-02-15", page: "Overview" });
  ok("loop returns final text", r.text.includes("₹250"), r);
  ok("trace has 2 tools", r.trace.length === 2 && r.trace.every((t: any) => t.ok), r.trace);
  ok("draft surfaced, not saved", r.drafts.length === 1 && (await runTool("list_tasks", {}, ctx, [])).length === before);
  ok("thought signature echoed back", JSON.stringify(sent[1].contents).includes("sig-1"));
  ok("function response sent", JSON.stringify(sent[1].contents).includes("functionResponse"));
  ok("system prompt has date + page", sent[0].systemInstruction.parts[0].text.includes("2025-02-15") && sent[0].systemInstruction.parts[0].text.includes("Overview"));
  ok("history passed", sent[0].contents.length === 3);
  // ---- overload handling: primary model 503 twice → falls back to the next model ----
  let calls: string[] = [];
  (globalThis as any).fetch = async (url: string) => { calls.push(url.split("/models/")[1].split(":")[0]);
    if (url.includes("gemini-3.5-flash-lite")) return { ok: false, status: 503, text: async () => '{"error":{"code":503,"message":"high demand"}}' };
    return { ok: true, json: async () => ({ candidates: [{ content: { role: "model", parts: [{ text: "fallback answer" }] } }] }) }; };
  const fb = await chat([], "hello", { as_of: "2025-02-15", page: "Overview" });
  ok("falls back to next model on 503", fb.text === "fallback answer" && fb.model === "gemini-3.6-flash" && calls.filter((c) => c === "gemini-3.5-flash-lite").length === 2, { fb, calls });
  (globalThis as any).fetch = async () => ({ ok: false, status: 503, text: async () => "busy" });
  const allBusy = await chat([], "hello", { as_of: "2025-02-15", page: "Overview" });
  ok("all models busy → deterministic figures, not a bare error", /didn't finish/.test(allBusy.text) && /Nisha Rao|confirmed/.test(allBusy.text) && (allBusy as any).fallback === true, allBusy.text);
  (globalThis as any).fetch = async () => ({ ok: false, status: 400, text: async () => '{"error":{"message":"API key not valid"}}' });
  let keyErr = ""; try { await chat([], "hello", { as_of: "2025-02-15", page: "Overview" }); } catch (e: any) { keyErr = e.message; }
  ok("bad key → clear error", /rejected the API key/.test(keyErr), keyErr);
  // ---- runaway tool loop → forced answer (mode NONE) after 3 tool rounds; minimal thinking requested ----
  const bodies: any[] = [];
  (globalThis as any).fetch = async (_u: string, init: any) => { const b = JSON.parse(init.body); bodies.push(b);
    if (b.toolConfig.functionCallingConfig.mode === "NONE") return { ok: true, json: async () => ({ candidates: [{ content: { role: "model", parts: [{ text: "forced final answer" }] } }] }) };
    return { ok: true, json: async () => ({ candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "get_overview", args: {} } }] } }] }) }; };
  const forced = await chat([], "loop forever", { as_of: "2025-02-15", page: "Overview" });
  ok("forced answer after 3 tool rounds", forced.text === "forced final answer" && bodies.length === 4, { n: bodies.length });
  ok("minimal thinking requested", bodies[0].generationConfig?.thinkingConfig?.thinkingLevel === "minimal");
  // ---- parallel tool calls in one round; streaming events ----
  let k = 0; const evs: any[] = [];
  (globalThis as any).fetch = async () => { k++; return { ok: true, json: async () => ({ candidates: [{ content: { role: "model", parts: k === 1
    ? [{ functionCall: { name: "get_snapshot", args: {} } }, { functionCall: { name: "engagement_vs_showup", args: { event_type: "nurture_email_sent", as_of: "2025-04-20" } } }]
    : [{ text: "done" }] } }] }) }; };
  const par = await chat([], "two tools", { as_of: "2025-04-20", page: "Overview" }, (e) => evs.push(e));
  ok("parallel tools in one round", par.trace.length === 2 && k === 2 && (par as any).rounds === 1, par);
  ok("progress events streamed", evs.filter((e) => e.type === "tool").length === 2 && evs[0].type === "status", evs);
  // ---- slow model: past 80% of budget → answer without more tools; gathered data used ----
  process.env.COPILOT_BUDGET_MS = "3000"; const modes: string[] = [];
  (globalThis as any).fetch = async (_u: string, init: any) => { const b = JSON.parse(init.body); modes.push(b.toolConfig.functionCallingConfig.mode);
    if (modes.length === 1) { await new Promise((r) => setTimeout(r, 2600)); return { ok: true, json: async () => ({ candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "get_snapshot", args: {} } }] } }] }) }; }
    return { ok: true, json: async () => ({ candidates: [{ content: { role: "model", parts: [{ text: "late answer from gathered data" }] } }] }) }; };
  const late = await chat([], "slow", { as_of: "2025-04-20", page: "Overview" });
  ok("past 80% of budget → forced answer (mode NONE)", late.text === "late answer from gathered data" && modes[1] === "NONE", { late: late.text, modes });
  (globalThis as any).fetch = async (_u: string, init: any) => { await new Promise((r, j) => { const t = setTimeout(r, 5000); init.signal?.addEventListener("abort", () => { clearTimeout(t); const e: any = new Error("aborted"); e.name = "AbortError"; j(e); }); }); return { ok: true, json: async () => ({}) }; };
  const hung = await chat([], "Which owner has the highest cost per confirmed?", { as_of: "2025-04-20", page: "Overview" });
  ok("model hangs → deterministic figures within budget", /didn't finish/.test(hung.text) && /Nisha Rao: ₹75,000 spend, 475 confirmed \(₹158\/confirmed\)/.test(hung.text) && (hung as any).ms < 10000, hung.text);
  delete process.env.COPILOT_BUDGET_MS;
  let n400 = 0; (globalThis as any).fetch = async (_u: string, init: any) => { const b = JSON.parse(init.body);
    if (b.generationConfig?.thinkingConfig) { n400++; return { ok: false, status: 400, text: async () => '{"error":{"message":"thinking_level is not supported"}}' }; }
    return { ok: true, json: async () => ({ candidates: [{ content: { role: "model", parts: [{ text: "ok without thinking" }] } }] }) }; };
  const nt = await chat([], "hi", { as_of: "2025-02-15", page: "Overview" });
  ok("steps thinking minimal → low → none if unsupported", nt.text === "ok without thinking" && n400 === 2, { nt, n400 });
  delete process.env.GEMINI_API_KEY;
  const nk = await chat([], "hello", { as_of: "2025-02-15", page: "Overview" });
  ok("no key → clear message", nk.text.includes("GEMINI_API_KEY"));
  console.log(fails ? `${fails} FAILED` : "ALL COPILOT TESTS PASSED"); process.exit(fails ? 1 : 0);
})();
