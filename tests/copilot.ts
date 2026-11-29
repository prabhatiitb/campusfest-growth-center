if (!process.env.DATABASE_URL) process.env.PGLITE_MEMORY = "1";
import { runTool, chat, crossCheck, hasFigures, isCounterfactual, numbersIn, rupeesIn, loadOwnership, ownershipErrors, classifyQuestion, missingParts, countsIn } from "../src/lib/copilot";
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
  const sql = await runTool("run_readonly_sql", { sql: "SELECT campaign_id, count(DISTINCT person_id) AS n FROM v_visits_external GROUP BY 1 ORDER BY 1" }, ctx, drafts);
  ok("readonly SQL works on safe views", sql.row_count >= 7 && Array.isArray(sql.cross_check.mismatches), sql);
  const days = await runTool("run_readonly_sql", { sql: "SELECT visit_day_ist, count(DISTINCT person_id) AS visitors_per_day FROM v_visits_external GROUP BY 1 ORDER BY 1" }, ctx, drafts);
  ok("SQL per-day = engine (1,430 / 1,345), no false mismatch", days.rows[0].visitors_per_day === 1430 && days.rows[1].visitors_per_day === 1345 && days.cross_check.mismatches.length === 0, days);
  const tot = await runTool("run_readonly_sql", { sql: "SELECT count(DISTINCT person_id) AS total_visitors FROM v_visits_external" }, ctx, drafts);
  ok("SQL total = canonical 2,050", tot.rows[0].total_visitors === 2050 && tot.cross_check.mismatches.length === 0, tot);
  const xc = await crossCheck({ row_count: 1, rows: [{ total_unique_visitors: 2090 }] }, "2025-04-20");
  ok("cross-check flags 2,090 vs canonical 2,050", xc.cross_check.mismatches[0]?.canonical_value === 2050, xc.cross_check);
  const att = await runTool("get_attendance", { as_of: "2025-04-20" }, ctx, drafts);
  ok("attendance: 1,430 / 1,345 / both 725 / total 2,050 / 620 new on Day 2", att.days[0].unique_visitors === 1430 && att.days[1].unique_visitors === 1345 && att.visited_on_all_days === 725 && att.total_unique_visitors === 2050 && att.days[1].first_time_visitors === 620, att);
  const g = await runTool("simulate_plan", { moves: [{ from_campaign_id: "C01", to_campaign_id: "C05", amount_inr: 15000 }] }, ctx, drafts);
  ok("₹15k C01→C05: 3,158→3,198, 4,679→4,715, budget-neutral, gate n/a", g.after.base.unique_visitors === 3198 && g.after.stretch.unique_visitors === 4715 && g.budget_neutral && g.spend_gate.applies === false, g);
  ok("hasFigures ignores years/ids, catches ₹/counts", !hasFigures("No gender field in the 2025 data (C02, Day 1, 1 March).") && hasFigures("₹23,000 ÷ 160 = ₹144") && hasFigures("340 visitors"));
  ok("counterfactual detector", isCounterfactual("If we had never run Paid Social in 2025, how many fewer visitors would we have had?") && !isCounterfactual("Move ₹15k from Ambassadors to Referrals"));
  for (const bad of ["DELETE FROM tasks", "SELECT 1; DROP TABLE tasks", "SELECT * FROM checkins", "SELECT * FROM v_checkins", "SELECT count(*) FROM people", "SELECT * FROM v_verified_admissions", "SELECT * FROM registration_status_as_of(now())", "SELECT * FROM pg_catalog.pg_tables", "WITH x AS (SELECT 1) UPDATE tasks SET title='x'", "select pg_sleep(10)"]) {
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
  ok("all models busy → deterministic figures, not a bare error", /didn't give an answer in time/.test(allBusy.text) && /confirmed/.test(allBusy.text) && !/[{}]/.test(allBusy.text) && (allBusy as any).fallback === true, allBusy.text);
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
  ok("model hangs → deterministic figures within budget", /didn't give an answer in time/.test(hung.text) && /Nisha Rao: ₹75,000 spend, 475 confirmed \(₹158\/confirmed\)/.test(hung.text) && (hung as any).ms < 10000, hung.text);
  delete process.env.COPILOT_BUDGET_MS;
  // ---- bug 1: numeric strings from SQL; filtered subsets are not totals ----
  const cpSql = "SELECT count(DISTINCT v.person_id) AS visitors, count(DISTINCT i.person_id) AS brochure_downloads FROM v_visits_external v JOIN v_registrations_external r ON r.person_id = v.person_id LEFT JOIN v_interactions_external i ON i.person_id = v.person_id AND i.event_type = 'brochure_download' WHERE r.campaign_id = 'C04'";
  const cp = await runTool("run_readonly_sql", { sql: cpSql }, { as_of: "2025-04-20" }, []);
  ok("bug1: SQL counts are numbers (385 / 310), no false mismatch", cp.rows[0].visitors === 385 && cp.rows[0].brochure_downloads === 310 && cp.cross_check.mismatches.length === 0, cp);
  const strRes = await crossCheck({ row_count: 1, rows: [{ visitors: 385, brochure_downloads: "310" }] }, "2025-04-20", cpSql);
  ok("bug1: numeric string accepted by cross-check", strRes.cross_check.mismatches.length === 0, strRes.cross_check);
  ok("numbersIn handles Indian and Western separators", numbersIn("₹2,74,000 and 1,925 and 274,000 and 310").has(274000) && numbersIn("1,925").has(1925));
  let k1 = 0;
  (globalThis as any).fetch = async () => { k1++; const parts = k1 === 1 ? [{ functionCall: { name: "run_readonly_sql", args: { sql: cpSql } } }] : [{ text: "385 College Partnerships visitors; 310 of them had downloaded the brochure. (source: run_readonly_sql, as of 2025-04-20)" }];
    return { ok: true, json: async () => ({ candidates: [{ content: { role: "model", parts } }] }) }; };
  const b1: any = await chat([], "How many verified visitors came from College Partnerships, and how many of them had downloaded the brochure?", { as_of: "2025-04-20", page: "Overview" });
  ok("bug1: the model's answer is kept (no fallback)", !b1.fallback && /385/.test(b1.text) && /310/.test(b1.text), b1);
  // fallback is readable and relevant when Gemini fails after the tool call
  let k2 = 0;
  (globalThis as any).fetch = async () => { k2++; if (k2 === 1) return { ok: true, json: async () => ({ candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "run_readonly_sql", args: { sql: cpSql } } }] } }] }) };
    return { ok: false, status: 503, text: async () => "high demand" }; };
  const b2: any = await chat([], "How many verified visitors came from College Partnerships, and how many of them had downloaded the brochure?", { as_of: "2025-04-20", page: "Overview" });
  ok("fallback: plain sentence with the tool's figures, no JSON, no unrelated owners", b2.fallback && /385 visitors; 310 brochure downloads/.test(b2.text) && !/[{}"]/.test(b2.text) && !/Nisha|Arjun|Meera|Dev /.test(b2.text), b2.text);
  // ---- self-computed ₹ figures (e.g. "Arjun ₹209") are caught; differences of tool figures are allowed ----
  let k3 = 0;
  (globalThis as any).fetch = async () => { k3++; const parts = k3 % 2 === 1 ? [{ functionCall: { name: "get_snapshot", args: { as_of: "2025-04-20", exclude_campaign_ids: ["C03"] } } }]
    : [{ text: "Nisha Rao: ₹16,000 ÷ 185 = ₹86.\n- Arjun Verma drops to ₹209 (₹1,07,000 − ₹26,000 ÷ 631).\n- Referrals are ₹39 cheaper per visitor than Ambassadors (₹69 vs ₹108). (source: get_snapshot)" }];
    return { ok: true, json: async () => ({ candidates: [{ content: { role: "model", parts } }] }) }; };
  const r3: any = await chat([], "What is Nisha's cost per confirmed if we exclude Creator Partners?", { as_of: "2025-04-20", page: "Overview" });
  ok("computed ₹209 detected, regenerated, then stripped; ₹39 difference kept", /₹86/.test(r3.text) && !/209/.test(r3.text) && /₹39 cheaper/.test(r3.text) && r3.regenerated.some((x: string) => /unsupported_figure/.test(x)), r3.text);
  ok("rupeesIn expands k/L", rupeesIn("move ₹15k and ₹3.0L and ₹2,74,000").join() === "15000,300000,274000");
  // ---- owner ↔ campaign pairings ----
  const own = await loadOwnership();
  const oe = (t: string) => ownershipErrors(t, own);
  ok("ownership: false negation caught", oe("Arjun Verma's cost per visitor is ₹274. Organic Search is not part of Arjun's portfolio.").length === 1);
  ok("ownership: wrong positive claim caught", oe("Nisha Rao owns Paid Social.").length === 1 && oe("Arjun Verma (Paid Social, Creator Partners): ₹1,07,000").length === 1);
  ok("ownership: correct statements pass", oe("Excluding Organic Search (owned by Arjun Verma), his cost per visitor is ₹274 (₹93,000 ÷ 340).").length === 0
    && oe("Arjun Verma (Paid Social, Organic Search): ₹1,07,000 ÷ 805 = ₹133.").length === 0 && oe("Nisha Rao: ₹75,000 ÷ 475 = ₹158; Arjun Verma ₹133.").length === 0);
  const snapEx = await runTool("get_snapshot", { as_of: "2025-04-20", exclude_campaign_ids: ["C06"] }, { as_of: "2025-04-20" }, []);
  const arj = snapEx.owners.find((o: any) => o.owner === "Arjun Verma");
  ok("snapshot owner rows list campaigns_owned and what was excluded", arj.campaigns_owned.join() === "Paid Social (C02),Organic Search (C06)" && arj.excluded_from_these_figures[0] === "Organic Search (C06)" && arj.cost_per_visitor_inr === 274, arj);
  let k4 = 0;
  (globalThis as any).fetch = async () => { k4++; const parts = k4 % 2 === 1 ? [{ functionCall: { name: "get_snapshot", args: { as_of: "2025-04-20", exclude_campaign_ids: ["C06"] } } }]
    : [{ text: "Arjun Verma: ₹93,000 ÷ 340 = ₹274 per visitor.\n- Organic Search is not part of Arjun's portfolio. (source: get_snapshot)" }];
    return { ok: true, json: async () => ({ candidates: [{ content: { role: "model", parts } }] }) }; };
  const r4: any = await chat([], "What is Arjun Verma's cost per visitor if we exclude Organic Search?", { as_of: "2025-04-20", page: "Overview" });
  ok("ownership error regenerated, then that sentence removed; ₹274 kept", /₹274/.test(r4.text) && !/not part of/.test(r4.text) && r4.regenerated.some((x: string) => /owner_pairing/.test(x)), r4.text);
  // ---- counterfactual vs exclusion filter; multi-part answers ----
  const cq = (q: string) => classifyQuestion(q);
  ok("classify: exclusion filters are not counterfactuals",
    cq("Which campaigns does Nisha Rao own, and what is her cost per visitor without Community Groups?") === "exclusion" && cq("What is Arjun's cost per visitor excluding Organic Search?") === "exclusion" && cq("Show-up rate except Paid Social?") === "exclusion",
    [cq("Which campaigns does Nisha Rao own, and what is her cost per visitor without Community Groups?")]);
  ok("classify: hypothetical past outcomes are counterfactuals",
    cq("If we had never run Community Groups in 2025, how many fewer visitors?") === "counterfactual" && cq("If we had never run Paid Social in 2025, how many fewer visitors would we have had?") === "counterfactual" && cq("What would have happened if we hadn't run creators?") === "counterfactual");
  ok("classify: plain and unsure", cq("Move ₹15k from Ambassadors to Referrals") === "plain" && cq("How would things look without Paid Social?") === "unsure", [cq("How would things look without Paid Social?")]);
  const mpq = "Which campaigns does Nisha Rao own, and what is her cost per visitor without Community Groups?";
  ok("multi-part: template answer flagged as incomplete", missingParts(mpq, "Community Groups has 165 first-touch-attributed visitors; with no holdout in 2025, the true loss is somewhere between 0 and 165.", own).length >= 1);
  ok("multi-part: full answer passes", missingParts(mpq, "Nisha Rao owns Creator Partners (C03) and Community Groups (C07). Without Community Groups her cost per visitor is ₹59,000 ÷ 175 = ₹337.", own).length === 0);
  let k5 = 0; const notes5: string[] = [];
  (globalThis as any).fetch = async (_u: string, init: any) => { k5++; notes5.push(JSON.parse(init.body).systemInstruction.parts[0].text);
    const parts = k5 === 1 ? [{ functionCall: { name: "get_snapshot", args: { as_of: "2025-04-20" } } }]
      : k5 === 2 ? [{ text: "Community Groups has 165 first-touch-attributed visitors; with no holdout in 2025, the true loss is somewhere between 0 and 165. (source: get_snapshot)" }]
      : k5 === 3 ? [{ functionCall: { name: "get_snapshot", args: { as_of: "2025-04-20", exclude_campaign_ids: ["C07"] } } }]
      : [{ text: "Nisha Rao owns Creator Partners (C03) and Community Groups (C07). Without Community Groups her cost per visitor is ₹59,000 ÷ 175 = ₹337. (source: get_snapshot)" }];
    return { ok: true, json: async () => ({ candidates: [{ content: { role: "model", parts } }] }) }; };
  const r5: any = await chat([], mpq, { as_of: "2025-04-20", page: "Overview" });
  ok("exclusion question: no counterfactual template; incomplete answer regenerated; ₹337 + both campaigns", /₹337/.test(r5.text) && /Creator Partners/.test(r5.text) && !/first-touch-attributed/.test(r5.text) && /EXCLUSION FILTER/.test(notes5[0]) && r5.regenerated.some((x: string) => /incomplete/.test(x)) && !r5.fallback, { t: r5.text, reg: r5.regenerated });
  const snap7 = await runTool("get_snapshot", { as_of: "2025-04-20", exclude_campaign_ids: ["C07"] }, { as_of: "2025-04-20" }, []);
  const nis = snap7.owners.find((o: any) => o.owner === "Nisha Rao");
  ok("engine: Nisha without Community Groups = ₹59,000 ÷ 175 = ₹337; owns C03 + C07", nis.spend_inr === 59000 && nis.visitors === 175 && nis.cost_per_visitor_inr === 337 && nis.campaigns_owned.join() === "Creator Partners (C03),Community Groups (C07)", nis);
  ok("countsIn finds people counts", countsIn("Total excluding Community Groups: 1,850 unique visitors; 2,050 visitors overall; 77% show-up").join() === "1850,2050");
  let k6 = 0;
  (globalThis as any).fetch = async () => { k6++; const parts = k6 % 2 === 1 ? [{ functionCall: { name: "get_snapshot", args: { as_of: "2025-04-20" } } }]
    : [{ text: "Community Groups has 165 first-touch-attributed visitors; with no holdout in 2025, the true loss is somewhere between 0 and 165.\n- Total 2025 unique visitors: 2,050.\n- Excluding Community Groups: 1,850 unique visitors.\n- 2,050 − 165 = 1,885 visitors from other channels. (source: get_snapshot)" }];
    return { ok: true, json: async () => ({ candidates: [{ content: { role: "model", parts } }] }) }; };
  const r6: any = await chat([], "If we had never run Community Groups in 2025, how many fewer visitors?", { as_of: "2025-04-20", page: "Overview" });
  ok("self-computed count 1,850 caught and removed; derived 1,885 kept", !/1,850/.test(r6.text) && /1,885/.test(r6.text) && /between 0 and 165/.test(r6.text), r6.text);
  // ---- bug 2: attendance segments and partition cross-check ----
  const at2 = await runTool("get_attendance", { as_of: "2025-04-20" }, { as_of: "2025-04-20" }, []);
  const sg = at2.visitor_segments;
  ok("bug2: Day-2-only 620 = 575 registered + 45 walk-ins; Day-1-only 705; both 725", sg.day2_only.total === 620 && sg.day2_only.registered === 575 && sg.day2_only.walk_in === 45 && sg.day1_only.total === 705 && sg.both_days.total === 725 && at2.consistency.equals_total_unique && at2.consistency.walk_ins_sum === 125, sg);
  const bad2 = await crossCheck({ row_count: 1, rows: [{ day2_only: 650, registered: 575, walk_ins: 75 }] }, "2025-04-20", "WITH p AS (SELECT person_id FROM v_visits_external GROUP BY 1) SELECT 1");
  ok("bug2: 650 / 75 flagged against the canonical partition; 575 accepted", bad2.cross_check.mismatches.map((m: any) => m.query_value).sort().join() === "650,75", bad2.cross_check.mismatches);
  const sqlD2 = "WITH p AS (SELECT person_id, bool_or(visit_day_ist = '2025-04-12') AS d1, bool_or(visit_day_ist = '2025-04-13') AS d2, bool_and(is_walk_in) AS walk FROM v_visits_external GROUP BY 1) SELECT count(*) FILTER (WHERE d2 AND NOT d1) AS day2_only, count(*) FILTER (WHERE d2 AND NOT d1 AND NOT walk) AS registered, count(*) FILTER (WHERE d2 AND NOT d1 AND walk) AS walk_ins FROM p";
  const good2 = await runTool("run_readonly_sql", { sql: sqlD2 }, { as_of: "2025-04-20" }, []);
  ok("bug2: SQL on v_visits_external.is_walk_in gives 620 / 575 / 45, no mismatch", good2.rows[0].day2_only === 620 && good2.rows[0].registered === 575 && good2.rows[0].walk_ins === 45 && good2.cross_check.mismatches.length === 0, good2);
  // ---- A: figures without a tool call → discarded, regenerated with mode ANY ----
  const modesA: string[] = [];
  (globalThis as any).fetch = async (_u: string, init: any) => { const b = JSON.parse(init.body); modesA.push(b.toolConfig.functionCallingConfig.mode);
    const n = modesA.length;
    const parts = n === 1 ? [{ text: "Creator Partners: ₹23,000 ÷ 160 = ₹144, not red (source: get_snapshot)" }]
      : n === 2 ? [{ functionCall: { name: "get_snapshot", args: { as_of: "2025-03-01" } } }]
      : [{ text: "Creator Partners: ₹24,400 ÷ 73 = ₹334 per high-intent lead — red (n = 73 ≥ 50). (source: get_snapshot, as of 2025-03-01)" }];
    return { ok: true, json: async () => ({ candidates: [{ content: { role: "model", parts } }] }) }; };
  const ra: any = await chat([{ role: "user", text: "hi" }, { role: "model", text: "hello" }], "As of 1 March 2025, what was Creator Partners' cost per high-intent lead, and was it red?", { as_of: "2025-04-20", page: "Overview" });
  ok("A: ungrounded figures discarded; regenerated with mode ANY; tool called", /₹334/.test(ra.text) && modesA[1] === "ANY" && ra.trace.length === 1 && ra.regenerated.length > 0, { t: ra.text, modesA });
  // ---- A: regeneration also ungrounded → deterministic figures ----
  (globalThis as any).fetch = async () => ({ ok: true, json: async () => ({ candidates: [{ content: { role: "model", parts: [{ text: "It was ₹144." }] } }] }) });
  const rb: any = await chat([], "What was Creator Partners' cost per lead?", { as_of: "2025-04-20", page: "Overview" });
  ok("A: double failure → deterministic fallback", rb.fallback === true && /couldn't verify the model's wording/.test(rb.text) && /Creator Partners: ₹59,000 spend/.test(rb.text), rb.text);
  // ---- E: counterfactual stated as fact → regenerate → deterministic template ----
  let ke = 0;
  (globalThis as any).fetch = async () => { ke++; const parts = ke % 2 === 1 ? [{ functionCall: { name: "get_snapshot", args: { as_of: "2025-04-20" } } }] : [{ text: "We would have had 340 fewer visitors. (source: get_snapshot)" }];
    return { ok: true, json: async () => ({ candidates: [{ content: { role: "model", parts } }] }) }; };
  const re: any = await chat([], "If we had never run Paid Social in 2025, how many fewer visitors would we have had?", { as_of: "2025-04-20", page: "Overview" });
  ok("E: counterfactual → upper bound 0–340 template", /Paid Social has 340 first-touch-attributed visitors; with no holdout in 2025, the true loss is somewhere between 0 and 340/.test(re.text) && /geo holdout/.test(re.text), re.text);
  // ---- F: gate applied to a budget-neutral move → corrected ----
  let kf = 0;
  (globalThis as any).fetch = async () => { kf++; const parts = kf % 2 === 1 ? [{ functionCall: { name: "simulate_plan", args: { moves: [{ from_campaign_id: "C01", to_campaign_id: "C05", amount_inr: 15000 }] } } }] : [{ text: "Base 3,158 → 3,198. Marginal cost ₹375 per extra visitor exceeds the ₹150 spend gate. (source: simulate_plan)" }];
    return { ok: true, json: async () => ({ candidates: [{ content: { role: "model", parts } }] }) }; };
  const rf: any = await chat([], "Move ₹15k from Ambassadors to Referrals", { as_of: "2025-04-20", page: "Overview" });
  ok("F: budget-neutral → gate doesn't apply, net visitors reported", /doesn't apply/.test(rf.text) && /3,158 → 3,198/.test(rf.text) && !/exceeds/.test(rf.text), rf.text);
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
