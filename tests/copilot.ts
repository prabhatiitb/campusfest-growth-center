if (!process.env.DATABASE_URL) process.env.PGLITE_MEMORY = "1";
import { runTool, chat } from "../src/lib/copilot";
let fails = 0; const ok = (n: string, c: boolean, x?: any) => { if (!c) fails++; console.log(`${c ? "PASS" : "FAIL"}  ${n}`, c ? "" : x ?? ""); };
(async () => {
  const ctx = { as_of: "2025-02-15" }; const drafts: any[] = [];
  const ch = await runTool("get_channel_metrics", { campaign_id: "C02" }, ctx, drafts);
  ok("channel metrics as-of from ctx", Math.round(ch[0].cost_per_high_intent_lead) === 250, ch[0]);
  const sig = await runTool("get_signals", { only_alerts: true }, ctx, drafts);
  ok("signals alerts include Paid Social red", sig.some((s: any) => s.scope_name === "Paid Social" && s.status === "red"));
  const ov = await runTool("get_overview", { as_of: "2025-04-20" }, ctx, drafts);
  ok("overview visitors 2050", ov.funnel.visitors === 2050);
  const sql = await runTool("run_readonly_sql", { sql: "SELECT campaign_id, count(DISTINCT person_id) AS n FROM v_verified_admissions GROUP BY 1 ORDER BY 1" }, ctx, drafts);
  ok("readonly SQL works", sql.row_count >= 7, sql);
  for (const bad of ["DELETE FROM tasks", "SELECT 1; DROP TABLE tasks", "SELECT * FROM checkins", "WITH x AS (SELECT 1) UPDATE tasks SET title='x'", "select pg_sleep(10)"]) {
    let threw = false; try { await runTool("run_readonly_sql", { sql: bad }, ctx, drafts); } catch { threw = true; }
    ok(`blocked: ${bad}`, threw);
  }
  const plan = await runTool("simulate_plan", { allocation: { C02: 10000, C05: 77000 } }, ctx, drafts);
  ok("simulate plan returns base/stretch", plan.base.unique_visitors > 3000 && plan.stretch.unique_visitors > plan.base.unique_visitors, plan.base);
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
    if (url.includes("gemini-3.8-flash")) return { ok: false, status: 503, text: async () => '{"error":{"code":503,"message":"high demand"}}' };
    return { ok: true, json: async () => ({ candidates: [{ content: { role: "model", parts: [{ text: "fallback answer" }] } }] }) }; };
  const fb = await chat([], "hello", { as_of: "2025-02-15", page: "Overview" });
  ok("falls back to next model on 503", fb.text === "fallback answer" && fb.model === "gemini-3.6-flash" && calls.filter((c) => c === "gemini-3.8-flash").length === 2, { fb, calls });
  (globalThis as any).fetch = async () => ({ ok: false, status: 503, text: async () => "busy" });
  const allBusy = await chat([], "hello", { as_of: "2025-02-15", page: "Overview" });
  ok("all models busy → friendly message", /overloaded/.test(allBusy.text), allBusy);
  (globalThis as any).fetch = async () => ({ ok: false, status: 400, text: async () => '{"error":{"message":"API key not valid"}}' });
  let keyErr = ""; try { await chat([], "hello", { as_of: "2025-02-15", page: "Overview" }); } catch (e: any) { keyErr = e.message; }
  ok("bad key → clear error", /rejected the API key/.test(keyErr), keyErr);
  // ---- runaway tool loop → forced answer (mode NONE) after step 5; low thinking requested ----
  const bodies: any[] = [];
  (globalThis as any).fetch = async (_u: string, init: any) => { const b = JSON.parse(init.body); bodies.push(b);
    if (b.toolConfig.functionCallingConfig.mode === "NONE") return { ok: true, json: async () => ({ candidates: [{ content: { role: "model", parts: [{ text: "forced final answer" }] } }] }) };
    return { ok: true, json: async () => ({ candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "get_overview", args: {} } }] } }] }) }; };
  const forced = await chat([], "loop forever", { as_of: "2025-02-15", page: "Overview" });
  ok("forced answer after tool-loop cap", forced.text === "forced final answer" && bodies.length === 6, { n: bodies.length });
  ok("low thinking requested", bodies[0].generationConfig?.thinkingConfig?.thinkingLevel === "low");
  let n400 = 0; (globalThis as any).fetch = async (_u: string, init: any) => { const b = JSON.parse(init.body);
    if (b.generationConfig) { n400++; return { ok: false, status: 400, text: async () => '{"error":{"message":"thinking_level is not supported"}}' }; }
    return { ok: true, json: async () => ({ candidates: [{ content: { role: "model", parts: [{ text: "ok without thinking" }] } }] }) }; };
  const nt = await chat([], "hi", { as_of: "2025-02-15", page: "Overview" });
  ok("drops thinkingConfig if unsupported", nt.text === "ok without thinking" && n400 === 1, nt);
  delete process.env.GEMINI_API_KEY;
  const nk = await chat([], "hello", { as_of: "2025-02-15", page: "Overview" });
  ok("no key → clear message", nk.text.includes("GEMINI_API_KEY"));
  console.log(fails ? `${fails} FAILED` : "ALL COPILOT TESTS PASSED"); process.exit(fails ? 1 : 0);
})();
