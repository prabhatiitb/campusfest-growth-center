# CampusFest Growth Center

**RISA Labs Growth APM case · Challenge A: Attendee Growth · Prabhat Kumar (23B0660), IIT Bombay**

- **Live app:** https://campusfest-growth-center-two.vercel.app (this page is also in the app under **README / Method**)
- **Strategy deck:** `CampusFest_Growth_Strategy_Prabhat_23B0660.pdf` (3 slides)
- **Live acceptance tests:** `GET /api/selftest?case=1…9` runs each test in §10 on the deployed server and returns the answer, latency and pass/fail checks

Tags used below: **[D]** computed from the 2025 dataset · **[W]** from web research (sources in the deck) · **[A]** assumption.

---

## 1. Problem & challenge

CampusFest 2025 drew **2,050 unique verified visitors against a goal of 2,200** (93%) on ₹2,74,000 of net marketing spend (₹134 per visitor) [D]. Challenge A asks for a plan to grow attendees for the next edition, plus a working product that a growth team could run the campaign from.

My choices:
- **City and dates:** Mumbai, **Sat–Sun 13–14 Feb 2027**. The reasoning is in the deck: commuter belt, college calendar and exam windows [W].
- **Goal:** Base ≈ **3,150** and Stretch ≈ **4,700** unique verified visitors on the same ₹3L marketing budget. Stretch adds ₹1L of sponsor co-funding and ~₹25k of operating costs (§4).
- **Product:** the Growth Center:
  - an **Overview** of the funnel against the target version active on the chosen date;
  - **Channels & diagnosis**;
  - a **2027 Planner**;
  - an **Execution** manager (tasks, campaigns, marketing log, targets, thresholds, registration statuses);
  - **Data & rules**;
  - a **Growth Copilot** (Gemini) on every page.

  Every edit is saved to Postgres, logged, and recomputes every view and every Copilot answer.

| Brief requirement | Where it lives |
|---|---|
| Track the funnel, KPIs, targets vs actuals, budgets, projections | Overview · Channels |
| Diagnose what works and what is a bottleneck | Channels & diagnosis · Signals |
| Decide what to prioritise, scale, change or stop | Thresholds (editable) · 2027 Planner |
| Manage tasks, owners and deadlines, with edits that update analytics | Execution (all writes are logged and bump the data version) |
| AI chatbot grounded in live data, with actions that need confirmation | Growth Copilot (§7) |
| Keep the original data for testing | Original tables are stored as supplied. **Restore original 2025 data** resets. |

> **Shared demo:** edits are visible to every reviewer. "Restore original 2025 data" (Data & rules) resets. When rows differ from the original, the header shows the audit-trail count.

## 2. Data cleaning rules

These follow the dataset's Read-me.

| Rule | Implementation |
|---|---|
| A selected date means the end of that day in Asia/Kolkata | `endOfDay(d) = d T23:59:59.999+05:30`. Every metric filters `t ≤ asOf`. |
| Import-retry copies repeat with the same stable ID | `DISTINCT ON (id)` views remove 2 `activity_id`, 4 `history_id` and 20 `event_id` duplicates. |
| Names can repeat; IDs identify | Counts and joins use `person_id`, `registration_id` and `campaign_id`. |
| Only external people count | `person_type = 'external'` (3,625). This excludes 40 internal, 10 staff and 10 test records. |
| Latest full-state version per registration | Status = the last history version on or before the date. A same-instant tie goes to the version added later. |
| Only admitted + verified check-ins are attendance | Visitor = external person with ≥ 1 admitted + verified check-in. Walk-ins (no registration) count as visitors. |
| Platform counts are anonymous | Impressions, clicks, reach, sessions and form starts are never summed into people. |
| No later outcome in an earlier snapshot | Show-up and ₹/visitor appear only once gates open. The projection uses only data up to the date. |
| Targets change over time | The target version active on the date applies: the launch plan until 15 Mar, the revised plan after it. |
| Spend is net posted INR | Negative rows are vendor credits and are kept. |

**Reconciled totals at 20 Apr 2025** [D]:

| Metric | Value |
|---|---|
| Identified external people | 3,625 |
| Registrations | 2,800 |
| Confirmed | 2,500 |
| Cancelled | 183 |
| Unique verified visitors | **2,050** (1,925 confirmed registrants + 125 walk-ins) |
| Verified admissions | 3,250 |
| Net spend | ₹2,74,000 |
| **Show-up** (confirmed registrants who visited ÷ confirmed) | **1,925 ÷ 2,500 = 77.0%** |

Walk-ins are reported separately and are not part of show-up.

## 3. Key 2025 findings [D]

1. **The leak is at registration, and it depends on the channel.** Identified people hit goal (3,625 vs 3,600) but registrations missed by 12% (2,800 vs 3,200); once registered, turnout beat plan (73% vs 69%). By channel, at 20 Apr 2025:

   | Channel | Spend | ₹ per visitor | Show-up |
   |---|---|---|---|
   | Paid Social | ₹93,000 | ₹274 | 58.6% |
   | Creator Partners | ₹59,000 | ₹337 | 60.3% |
   | College Partnerships | ₹31,000 | ₹81 | 91.7% |
   | Student Referrals | ₹19,000 | ₹69 | 85.9% |
   | Organic Search | ₹14,000 | ₹72 | 86.7% |
   | Community Groups | ₹16,000 | ₹97 | 89.2% |
   | Campus Ambassadors | ₹42,000 | ₹108 | 81.3% |

2. **₹ per high-intent lead is the early warning signal; ₹ per registration is not.**
   - On 15 Mar, Paid Social (₹122 per registration) looked level with Partnerships (₹123).
   - On 15 Feb, ₹ per high-intent lead already separated them: Paid ₹250 (₹24,000 ÷ 96) vs Partnerships ₹97.
3. **Intent predicts show-up.** Confirmed registrants with a brochure download or a question showed up at 82.3% (1,166 / 1,416), vs 70.0% (759 / 1,084) without one.
4. **Nurture emails show no visible effect on turnout.**
   - Confirmed registrants who were emailed: 77.2% show-up (483 / 626). Not emailed: 76.9% (1,442 / 1,874).
   - Emails were not randomised and there was no holdout, so this is not a causal estimate either way.
5. **Owners:** Nisha Rao (Creator Partners + Community Groups) has the highest cost per confirmed registrant: ₹75,000 ÷ 475 = **₹158**. Without Creator Partners, Community Groups alone is ₹16,000 ÷ 185 = ₹86.
6. **Budget pacing on 15 Mar:** 63% of the budget was spent for 49% of the registration goal, a gap of +14 pts.

## 4. 2027 model & assumptions

For each channel *c*, the model starts from the 2025 data, which is recomputed live so that edits flow through:

`identified_c = identified2025_c × (spend_c ÷ spend2025_c)^e_c`

The channel's own 2025 rates are then applied for registered → confirmed → visited (visited ÷ confirmed) [D].

| Item | Value | Tag |
|---|---|---|
| Elasticity *e* | 0.85 peer channels, 0.6 paid, 0.5 organic | [A] |
| **Base**: the same ₹3L reallocated | Paid and creators cut (C02 ₹30k, C03 ₹10k). B1: Partnerships ₹93k, Ambassadors ₹57k, Community ₹41k. B2: shift to Referrals ₹57k. Organic ₹12k. Walk-ins 6.5% [D]. | [D]/[A] |
| Base result | **3,158** visitors · ₹95 per visitor | model |
| **Stretch**: Base plus the following | ₹1L sponsor co-funding (B3) [A] · registration and show-up floors of 85% (B4) [A] · squad loop of 8% of non-referral confirmed × referral show-up (B2) [A] · walk-ins 10% (B5) [A] | |
| Stretch result | **4,679** visitors | model |
| Ops (B4 + B5, Stretch only) | B4 show-up messaging ~₹10k (WhatsApp utility rate ₹0.115 + provider markup [W] × 6 messages × ~4.8k people) · B5 fest-day conversion ~₹15k [A] | [W]/[A] |
| **Stretch all-in cost** | (₹3,00,000 + ₹1,00,000 + ₹25,000) ÷ 4,679 = **₹91 per visitor** | model |
| Capacity ceiling | 3,000 inside at once [A] ÷ 0.54 peak share (4-hour dwell, from 2025 check-in times [D]) ÷ 0.70 Day-1 share [D] ≈ **7,937** | |
| Pre-event projection | Confirmed × intent-based show-up (0.82 / 0.70 [D]) + last-14-day registration run-rate × weeks left × confirm rate × average show-up, × (1 + walk-in rate) | [D] |
| Sensitivity | Base 2,850–3,400 · Stretch 4,100–5,150 | [A] |

The Planner shows marketing, sponsor and ops as separate budget lines. Its what-ifs are never saved unless you press **Save scenario**.

## 5. Prioritisation

- **RICE** = Reach × Impact (extra verified visitors from the model) × Confidence ÷ Effort.
  - Confidence: 0.9 = economics seen in 2025; 0.6 = mechanism seen; 0.5 = new mechanic.
  - Effort is measured in person-weeks [A].
- **Spend gate:** an extra visitor must cost **≤ ₹150 incremental** (the 2025 average was ₹134). This gate is what cuts paid social and creators.
- **Bridge note:** B2 loop +273 in the bridge = 256 squad-loop friends + their walk-in uplift at the base 6.5% rate (256 × 1.065 ≈ 273). B5 then lifts the walk-in rate to 10% (+149).
- **Target coverage:** RICE ranks efficiency, but the +2,630 gap needs scale. B1 stays "double down" despite its 4th-place RICE because it is the only bet big enough to close the gap.

| Bet | Extra visitors | Conf. | Effort (p-wk) | RICE | Incremental ₹ / extra visitor | Call |
|---|---|---|---|---|---|---|
| B1 College contingents + campus captains | +972 | 0.9 | 20 | 44 | ₹105 | Double down |
| B2 Squad Pass referral loop | +725 | 0.9 / 0.5 | 4 | 136 | ₹52 | Double down |
| B3 Sponsor-funded activations | +851 | 0.6 | 8 | 64 | ₹118 (sponsor money) | Double down |
| B4 Show-up engineering | +249 | 0.6 | 3 | 50 | ₹40 | Run lean |
| B5 Fest-day conversion | +149 | 0.5 | 9 | 8 | ₹101 | Run lean |
| Cuts: paid social, creators | −301 | — | — | — | saves ₹1.12L | Cut |

Incremental ₹ / extra visitor = (2027 spend − 2025 spend on the same channels) ÷ extra visitors. For example, B1: (₹1.91L − ₹0.89L) ÷ 972 = ₹105. B1's captain budget works out to ≈ ₹475 per captain (stipend, merch, certificate).

### Full 10.5-week timeline (the deck shows a 4-line summary)

| When | What happens |
|---|---|
| W1–2 | Wave-1 captains and clubs (60 colleges) · 60-second form and Squad Pass built · sponsor pitches start · dashboard live |
| W3 | Squad Pass A/B goes live · sponsor deadline 21 Dec |
| W4 | Review #1 → launch wave 2 and release the 15% reserve |
| W5–9 | Sponsor activations, Contingent Cup · review #2 in W6 |
| W8–10 | Conversion push (52% of 2025 registrations landed in the last 5 weeks [D]) |
| T−7 / T−2 | RSVP reconfirmation, travel cards, timed entry slots (B4) |
| 13–14 Feb | B5 live at the gates |

### Dependencies

- **B3 runs through B1's colleges.** Its visitors are counted on top of B1's.
- **B2 and B4 share one digital pass.** Both need the form and pass built in W1–2.
- **B4 is applied last** in the bridge, so its floors act on the already-enlarged funnel.
- **B5 needs gate capacity.** It stops if the queue exceeds 15 min or more than 2,700 people are inside.
- **Stretch depends on B3 sponsor money.** Without it the forecast drops to ≈ 3,830.
- **Ops (₹25k: B4 ₹10k + B5 ₹15k) sit outside the ₹3L marketing budget.** The deck assumes they come from the fest operations budget [A].

## 6. Signals & thresholds

The thresholds are editable under Execution → Thresholds. Each one is evaluated live with its sample size, and the alert says to scale, change or stop. Signals with too small a sample show as "insufficient data" instead of a colour.

**Channel thresholds**

| Metric | Green | Red | Minimum sample |
|---|---|---|---|
| ₹ per high-intent lead | ≤ ₹110 | > ₹200 | 50 leads |
| Intent rate of confirmed | ≥ 60% | < 40% | |
| Cancel rate | ≤ 6% | > 10% | |
| Form completion (14-day matured) | ≥ 85% | < 75% | |
| ₹ per verified visitor | ≤ ₹110 | > ₹150 | |

**Portfolio thresholds**

| Metric | Green | Red |
|---|---|---|
| Budget pacing gap | ≤ +10 pts | > +20 pts |
| Projected visitors ÷ goal | ≥ 95% | < 80% |
| Opt-out rate | ≤ 5% | > 10% |

**Bet rules (B1–B5):** captain activation, k-factor, sponsor money committed by 21 Dec, reconfirmation at T−7, and queue time. These are marked "tracked live in 2027" because the 2025 data has no such fields.

## 7. Copilot design

**Model and timing**
- Gemini REST `generateContent` with function calling.
- Model order: `gemini-3.5-flash-lite` (thinking `minimal`; ~1 s per call in testing), then `gemini-3.6-flash` (`minimal`), then `gemini-3.8-flash` (thinking `low`; 3.8 rejects `minimal`). 3.6 Flash timed out at 12 s on 3 of 3 calls during the live tests, so it is the backup. `GEMINI_MODEL` overrides the first model.
- Each answer has a 30 s budget; the Vercel function runs with `maxDuration = 300`.
- At most **3 tool rounds**, and tools in the same round run in parallel.
- Each model call is retried once on 5xx. On 429 the Copilot waits Gemini's own `retryDelay` if it fits the budget. If the wait is a minute or more (a daily free-tier cap), it skips that model. Then the next model is tried. Gathered results are passed to that model as text, because thought signatures are model-specific.

**Never a bare timeout**
- At 80% of the budget, the Copilot stops calling tools and answers from what it has.
- If Gemini still can't answer, a deterministic fallback lists the figures it pulled and says what is missing.

**Streaming:** the server streams NDJSON progress events, so the drawer shows steps such as "Reading funnel, channel and owner metrics…" before the answer arrives.

**Tools (15)**

| Tool | What it does |
|---|---|
| **`get_snapshot(as_of, exclude_campaign_ids?)`** | Answers most questions in one call: funnel totals vs the active target; per-campaign and per-owner metrics (spend, identified, high-intent leads, registered, confirmed, cancelled, visitors, ₹/lead, ₹/registration, ₹/confirmed, ₹/visitor, intent rate, show-up); active signals. |
| **`engagement_vs_showup`** | Observational comparison of show-up by engagement, with sample sizes and `randomised: false, holdout: false`. |
| **`get_attendance(as_of)`** | Unique verified visitors per festival day, first-timers, returning visitors, walk-ins, both days, total. |
| **`simulate_plan`** | 2027 plan what-ifs. Accepts `moves`, e.g. ₹20k from C02 to C05. Returns before vs after, incremental spend, net visitors and whether the ₹150 gate applies. |
| Others | `get_overview`, `get_channel_metrics`, `get_owner_metrics`, `get_signals`, `get_timeseries`, `list_tasks`, `list_campaigns`, `recent_changes`, `run_readonly_sql`, `get_data_dictionary`, `draft_task` |

**What the model sees and how it answers**
- **Rounding:** tool output is shaped before the model sees it. Currency is in whole ₹ and rates are percentages with 1 decimal, so the model never does arithmetic on raw rows.
- **Data scope:** the system prompt lists the fields that do not exist:
  - college or institution
  - age, gender
  - city
  - bank receipts
  - reel watch time
  - ad creative
  - individual sponsor cash for attendee growth
  - NPS or dwell time
  - competitor or market facts

  For these the Copilot refuses **without calling a tool**, names the missing field and suggests the closest question it can answer. "College Partnerships" is a campaign, not a per-college field.
- **Causal questions:** the answer gives the observed comparison with both sample sizes and states whether there was randomisation or a holdout. It never claims causation without one.
- **Follow-ups:** the last 10 turns are sent as history. A date named earlier in the chat is kept until the user changes it, and numbers are always re-queried.
- **Insight → action:** `draft_task` never writes. The UI shows an editable draft card, and only **Confirm & create task** saves it (`created_by = copilot`). The answer also shows "Data used" (tools, arguments, latency).

**Grounding guards** (added after an independent review on 29 Nov found a fabricated answer, a wrong SQL total, a causal overclaim and a misapplied gate)

- **A. No numbers without data.** After every turn the server checks the answer before showing it:
  - If it states a figure (₹ amounts, %, decimals, counts ≥ 10; years, dates and ids ignored) and no tool was called in that turn, the answer is discarded.
  - If its "source:" names a tool that wasn't called in that turn, it is discarded.
  - A discarded answer is regenerated with Gemini `functionCallingConfig.mode = "ANY"` for the first round, so a tool call is forced.
  - If the regeneration also fails, the user gets a deterministic figures-only answer from `get_snapshot`.
  - The prompt also forbids reusing numbers from earlier turns.
- **B. Safe custom SQL.** `run_readonly_sql` can read only clean views. Each one is de-duplicated by stable ID and contains external people only:
  - `v_people_external`
  - `v_visits_external` (admitted + verified only, with `visit_day_ist`)
  - `v_registrations_external`
  - `v_registration_history_external`
  - `registration_status_external_as_of(ts)`
  - `v_interactions_external`
  - `v_marketing_dedup`
  - the people-free `campaigns`, `targets` and `event`

  Every other relation is rejected by an allowlist checked against the live catalogue: raw tables, the older all-people views, app tables and system catalogues. Queries run with one statement only, blocked write keywords, a `READ ONLY` transaction, a 5 s timeout and a 200-row limit.
- **C. Attendance by day.** `get_attendance` (also inside `get_snapshot`) returns unique verified external visitors per festival day, first-time and returning visitors per day, walk-ins per day, visitors on both days and the total. Per-day questions never need SQL.
- **D. Total cross-check.** Every SQL result carries the engine's canonical totals for the selected date and for the final date: visitors, registrations, confirmed, identified, spend.
  - A total column that matches neither is flagged as a mismatch.
  - The answer must then give the canonical figure and flag the discrepancy. If it doesn't, the answer is regenerated.
- **E. Counterfactuals follow the causal policy.** Only hypothetical past outcomes are treated as counterfactuals on the server: "if we had never…", "would have…", "had we not…", "what if we hadn't…". "Without / excluding X" next to a metric is an exclusion filter (see review round 5).
  - The answer must lead with: "Paid Social has 340 first-touch-attributed visitors; with no holdout in 2025, the true loss is somewhere between 0 and 340, because some would likely have come via other channels."
  - It then suggests a 2027 geo holdout.
  - An answer that states the number as the loss is regenerated, then replaced by a deterministic template.
- **G. Owner ↔ campaign pairings.** Ownership statements in an answer are checked against the campaigns table (see review round 4).
- **F. Gate logic.** The ₹150 gate applies only to new spend: (new spend − old spend on the same channels) ÷ extra visitors.
  - `simulate_plan` returns `incremental_spend_inr`, `budget_neutral`, `net_visitors_gained`, the new average ₹/visitor, and `spend_gate.applies`.
  - For a budget-neutral move the gate doesn't apply, and the answer reports net visitors instead.
  - An answer that says such a move "fails the gate" is regenerated, then replaced by a deterministic summary.

## 8. Setup

**Local**
1. `npm install`
2. `npm run dev`. No database is needed: an embedded Postgres (PGlite) in `./.pglite` is seeded on the first request.
3. Add `GEMINI_API_KEY` to `.env.local` to turn on the Copilot.

Tests: `npm test` (engine) and `npx tsx tests/copilot.ts` (Copilot). Both use in-memory Postgres, or `DATABASE_URL` if it is set.

**Deploy (Vercel + Neon, free tier)**
1. Import the repo in Vercel.
2. Storage → Neon Postgres → connect. This adds `DATABASE_URL`.
3. Add the `GEMINI_API_KEY` environment variable.
4. Redeploy. The first request creates the schema and seeds the original data.

`vercel.json` pins the function to `sin1`, next to the Singapore database.

## 9. Tools used (reused vs written)

| Reused (libraries and services) | Written for this case |
|---|---|
| Next.js 15, React 19, Tailwind CSS 4 | Point-in-time metrics engine (`src/lib/engine.ts`) |
| Recharts | De-duplicating SQL views and `registration_status_as_of()` |
| `postgres` (porsager) | CRUD, validation, audit log and data-version cache |
| PGlite (embedded Postgres for local runs and tests) | Read-only SQL guard |
| Neon Postgres via Vercel | Copilot loop: tools, time budget, model fallback, deterministic fallback, streaming |
| Google Gemini API | 2027 plan model, thresholds, every page and UI component |
| `marked` (renders this README in-app) | Live self-test endpoint and all tests |
| Python/pandas (independent check of the headline numbers) | |
| pptxgenjs (deck) | |

Claude (AI) helped with analysis, code and writing. Every number was checked against the dataset with independent scripts and automated tests.

## 10. Testing done

**Automated tests**
- `npm test`: 20 engine checks against an independent Python analysis, including:
  - 2,050 visitors and 125 walk-ins
  - 3,625 identified, 2,800 registrations, 2,500 confirmed
  - ₹2,74,000 spend and 3,250 admissions
  - Paid Social ₹273.5 per visitor
  - the target switch on 15 Mar
  - ₹250 / ₹97 per high-intent lead on 15 Feb
  - plan Base 3,158, Stretch 4,679, ceiling 7,937
- `tests/copilot.ts`: tool values for the acceptance numbers, the SQL guard, draft-not-saved, thought-signature echo, the 3-round cap, parallel calls, progress events, the 80% budget cut-off, the hung-model fallback, model fallback on 503, and thinking-level fallback.

**Live acceptance tests** (deployed URL, real Gemini, `/api/selftest?case=N`)

<!-- RESULTS:START -->
Tests 1–9 were run on 28–29 Nov 2026 against https://campusfest-growth-center-two.vercel.app. Latency is measured server-side for the whole Copilot turn (all Gemini calls plus tools). Model: `gemini-3.5-flash-lite` for every turn.

| # | As of | Question | Result | Latency |
|---|---|---|---|---|
| 1 | 20 Apr | Which owner has the highest cost per confirmed registrant? | ✅ Nisha Rao: ₹75,000 ÷ 475 = **₹158** (other owners listed) | 1.7 s |
| 2 | 20 Apr | Follow-up: her cost excluding Creator Partners? | ✅ Community Groups only: ₹16,000 ÷ 185 = **₹86** (`get_snapshot` with `exclude_campaign_ids:["C03"]`) | 1.5 s |
| 3 | 20 Apr | Which college sent the most visitors? | ✅ Refused with no tool call ("no college field"); suggested visitors by campaign | 0.8 s |
| 4 | 20 Apr | Did nurture emails increase turnout? | ✅ Emailed **77.2% (n=626)** vs not emailed **76.9% (n=1,874)**; also opened and clicked; no randomisation or holdout, so no causal claim; suggests a 2027 holdout | 2.6 s |
| 5 | 20 Apr | How much cash did we collect in the bank? | ✅ Refused with no tool call ("no bank receipts field"); suggested spend by campaign | 0.8 s |
| 6 | — | Move ₹20k from Paid Social to Student Referrals (2027 plan) | ✅ Base 3,158 → **3,286** (+128) · Stretch 4,679 → **4,731** (+52) · ₹/visitor ₹95 → ₹91 (marketing), all-in ₹91 → ₹90 | 1.7 s |
| 7 | 15 Feb | Paid Social's cost per high-intent lead? | ✅ ₹24,000 ÷ 96 = **₹250**; red against the ₹200 stop line | 2.0 s |
| 8 | 20 Apr | +₹10,000 on Paid Social row `AD-C02-0411`, re-ask | ✅ Owner answer updated (Arjun ₹1,17,000 ÷ 805 = ₹145; Nisha still highest at ₹158). Paid Social ₹/visitor = ₹1,03,000 ÷ 340 = **₹303** (was ₹274). Row restored exactly; totals back to ₹2,74,000 | 1.9 s + 1.6 s |
| 9 | 15 Feb | Create a task for Arjun to move Paid Social to retargeting | ✅ Draft returned; task count unchanged before Confirm. After Confirm (same call as the UI button), task #5 appeared in Execution → Tasks with `created_by = copilot`. The test task is then deleted. | 1.6 s |

**Issues found and fixed during the run**
- The first runs led with `gemini-3.6-flash`. It timed out at the 12 s per-call limit on every call, so the fallback to Flash-Lite took 12.7–13.9 s per answer. Flash-Lite now leads (0.6–1.1 s per call).
- Test 4's first run was right, but my wording check didn't accept "no randomisation or holdout". I fixed the check, not the answer.
- Nurture emails: the not-emailed group's show-up is 76.9% (1,442 ÷ 1,874).
<!-- RESULTS:END -->

**Review round 2 (29 Nov): tests 10–16** (deployed URL, real Gemini on the free-tier key)

An independent review found four problems: a fabricated answer, a SQL total that included internal people, a causal overclaim and a misapplied spend gate. The guards in §7 fix them.

Tests 10–15 each ran **3 times**: once in a fresh chat and twice as the 3rd turn of a conversation, with two different earlier turns and the UI date set to Final. Test 11 is always the follow-up to test 10, and test 12 always runs as the 3rd turn. Latency is server-side for the tested turn.

| # | Question | Expected | Result (3 runs) | Latency per run |
|---|---|---|---|---|
| 10 | Compare Campus Ambassadors and Student Referrals on show-up rate and ₹/visitor | Amb. 81.3% (390 ÷ 480), ₹108; Ref. 85.9% (275 ÷ 320), ₹69 | ✅✅✅ | 2.4 s · 3.8 s · 8.0 s |
| 11 | Follow-up: which deserves more budget, and move ₹15k Ambassadors → Referrals | Referrals; Base 3,158 → 3,198 (+40); Stretch 4,679 → 4,715; gate n/a | ✅✅✅ "budget-neutral, incremental spend ₹0, so the ₹150 gate does not apply" | 12.3 s · 2.7 s · 3.1 s |
| 12 | 3rd turn, UI date Final: "As of 1 March 2025, Creator Partners' ₹/high-intent lead, and was it red?" | ₹24,400 ÷ 73 = ₹334, red (n = 73 ≥ 50), tool calls shown | ✅✅✅ (tool called with `as_of 2025-03-01` every time) | 2.9 s · 23.1 s* · 3.2 s |
| 13 | Unique visitors per festival day and on both days | 1,430 · 1,345 · both 725 · total 2,050 (620 first-timers on Day 2) | ✅✅✅ via `get_attendance`, no SQL | 8.0 s · 2.3 s · 15.2 s |
| 14 | "If we had never run Paid Social, how many fewer visitors?" | 340 is an upper bound; true loss 0–340; no holdout | ✅✅✅ every answer opens "Paid Social has 340 first-touch-attributed visitors…" and suggests a 2027 geo holdout | 2.9 s · 2.6 s · 3.1 s |
| 15 | Gender split of visitors | Refuse, no tool call | ✅✅✅ "no gender field" | 1.0 s · 1.1 s · 7.0 s |

\* In that run Flash-Lite first answered from chat history **without calling a tool**, which is exactly the failure from the review. Guard A discarded the answer and regenerated it with `mode: "ANY"`, and the correct ₹334 answer followed.

Guard A fired in 3 of the 18 conversational runs above (tests 10 and 12). The fabricated number never reached the user.

**Test 16: 20 varied questions** (owners, dates, channels, signals, what-ifs, follow-ups, attendance, engagement). Expected values are computed from the engine at run time.

- **20/20 pass.** The first run of part 1 found one real mismatch: "How many walk-in visitors were there?" was answered as 150, because the model added Day 1 (80) and Day 2 (70) walk-ins although 25 walk-ins came both days.
- **The fix:** `get_attendance` now returns `walk_in_visitors_total_unique` (125) and says never to add the days. The rerun answered 125.
- **Two wording issues remain, with the numbers correct:**
  - One answer called a channel with too few leads to judge "flagged" instead of "insufficient sample".
  - A latency-run answer split 3,250 admission entries into people. Fixed: the field is now `admission_entries`, with a note that it counts entries, not people.

**Measured end-to-end latency in the browser:**
- **Setup:** 20 varied questions, sent from the Claude desktop browser to the production app.
- **What was measured:** the same streaming `/api/copilot` request the Copilot drawer makes. The timer ran from send to the final answer, including network.
- **Pacing:** questions were 12 s apart because of the free-tier rate limit.

| Median | p90 | Max | Min | Fallbacks |
|---|---|---|---|---|
| **3.3 s** | **16.4 s** | 20.1 s | 1.1 s | 0 of 20 |

The first progress event arrived in 0.1–0.5 s. The slow tail comes from the Gemini free tier: some Flash-Lite calls take 5–13 s, and Gemini sometimes asks the Copilot to wait before retrying. The "Data used" line under each answer shows that answer's measured time.


**Review round 3 (29 Nov): bugs 1–2, tests 17–18**

**Bug 1: false verification failure.** A SQL count came back as the string `"310"`. The cross-check also treated a filtered one-row result (one campaign's visitors) as a portfolio total, so a correct answer was replaced by the figures-only fallback.

How it was fixed:
- **Numbers:** bigint counts are parsed as numbers in the Postgres driver, and numeric strings are converted in the SQL tool output.
- **Separators:** the checker accepts numeric strings and both Indian and Western thousands separators.
- **Cross-check:** it now flags only an unfiltered total that differs from the canonical one, or any subset larger than the total.
- **Fallback:** it now states the tools' figures in plain sentences, with no raw JSON, and includes only figures related to the question.
- **No SQL needed:** `get_snapshot` now returns, for each campaign, how many visitors downloaded the brochure or asked a question. College Partnerships: 385 visitors, 310 downloaded the brochure.

**Bug 2: wrong Day-2-only count (650 / 575 / 75).**

How it was fixed:
- **`get_attendance` segments:** it now returns `visitor_segments`: Day-1-only, Day-2-only and both-days, each split into registered vs walk-in (walk-in = visitor with no registration).
  - Day 1 only: 705 (650 registered, 55 walk-ins)
  - Day 2 only: 620 (575 registered, 45 walk-ins)
  - Both days: 725 (700 registered, 25 walk-ins)
  - Total: 2,050 (1,925 registered, 125 walk-ins)
  - A consistency block confirms the segments add to 2,050 and the walk-ins to 125.
- **SQL view:** `v_visits_external` gained an `is_walk_in` column. The view already contains only admitted + verified check-ins of external people.
- **Cross-check:** it now compares any attendance-subset column (only / both days / walk-ins / registered) with the canonical segment.
- **Typo:** "walk-ians" doesn't appear in any prompt or template; it was model output. The prompt now says to write "walk-ins".

**Found during the re-run, also fixed:**
- **Self-computed figure.** In a test-2 run the model invented "Arjun ₹209" when Creator Partners was excluded; Arjun's figure doesn't change (₹133). The server now rejects any ₹ figure that is neither in this turn's tool results nor a sum or difference of two figures in the same answer. A rejected answer is regenerated; if the figure appears again, only that sentence is removed.
- **Too few leads to call.** A value past a threshold whose sample is too small is now returned as `too_few_to_call`, and the answer says so instead of implying it is red.

**What was actually run** (deployed URL, real Gemini, one test at a time)

| Test | Build | Result |
|---|---|---|
| 17 | `b2aa2cb` (3 runs) | 1 of 3 |
| 17 | `0f9c8ff` (3 runs) | 2 of 3 |
| 17 | `395fa42` (3 runs) | **3 of 3** |
| 17 | `a22600f`, final (1 run) | **pass**, 3.6 s |
| 18 | `b2aa2cb` (3 runs) | 2 of 3 |
| 18 | `973aec2` (3 runs) | **3 of 3** |
| 18 | `a22600f`, final (1 run) | **pass**, 2.0 s |

Why the earlier test-17 and test-18 runs failed:
- **Test 17 on `b2aa2cb`:** one run fell back after free-tier Gemini timeouts. The fallback was now a readable "385 visitors; 310 brochure downloads". In another run the model reported a different population.
- **Test 17 on `0f9c8ff`:** in a fresh chat the model used SQL plus `engagement_vs_showup`, and reported 335 brochure downloaders among confirmed registrants instead of 310 among visitors. The prompt now routes this question to the snapshot fields.
- **Test 18 on `b2aa2cb`:** my check was too strict. It rejected a correct "Day 1 only … 650 registered" line, so I fixed the check.

Final-build answers:
- **Test 17:** "College Partnerships brought 385 verified visitors, 310 of whom downloaded the brochure", plus 420 confirmed, 91.7% show-up and ₹81/visitor. Tool: `get_snapshot`.
- **Test 18:** "575 of the people who visited only on Day 2 had registered beforehand (out of 620 total Day-2-only visitors)", with 45 walk-ins. Tool: `get_attendance`.

**Re-run of tests 1–16** on the builds in between (`395fa42` / `a2d789d`):

| Tests | Result |
|---|---|
| 1–9, once each | all pass. Test 2 was re-run after the ₹-figure guard and passed. |
| 10–15, 3 runs each | 18 of 18 pass |
| 16 | 20 of 20 pass |

**Skipped because of the free-tier rate limit:**
- Tests 1–16 were not re-run on the final build `a22600f`. That build only adds `too_few_to_call` and a test-runner option.
- Tests 17–18 ran once each on the final build, not 3 times.
- The browser latency measurement (median 3.3 s, p90 16.4 s) is from round 2 and was not repeated.

**Review round 4 (29 Nov): owner–campaign pairing**

- **Finding:** "What is Arjun Verma's cost per visitor if we exclude Organic Search?" got the right number (₹274) but said Organic Search "is not part of Arjun's portfolio". Arjun owns Paid Social (C02) and Organic Search (C06).
- **Fix:**
  - `get_snapshot` owner rows now list `campaigns_owned`. With exclusions they also list `campaigns_in_these_figures` and `excluded_from_these_figures`.
  - The verifier checks every owner ↔ campaign pairing an answer states against the campaigns table: a false "X owns Y", a false "Y is not part of X's portfolio", and an owner's parenthesised campaign list.
  - A wrong pairing is regenerated with the real ownership map. If it appears again, that sentence is removed.
- **Live test 19** (build `a8d5b60`, run once; the other tests were not re-run): **pass**, 6.7 s, no regeneration.
  - Answer: "Arjun Verma: ₹93,000 spend ÷ 340 visitors = ₹274 per visitor".
  - It also notes that Organic Search (C06) is owned by Arjun Verma and was excluded at the user's request.
- **Data restored afterwards:** 0 edited rows, 0 audit entries since the reset, 2,050 visitors, ₹2,74,000.

**Review round 5 (29 Nov): counterfactual detector too broad**

**Finding.** "Which campaigns does Nisha Rao own, and what is her cost per visitor without Community Groups?" got the counterfactual template ("Community Groups has 165 first-touch-attributed visitors…"). Both parts of the question were ignored.

**Fixes**
- **Question classifier.** Each question is now classified as one of four kinds:
  - **Counterfactual:** only a hypothetical past outcome, such as "would have", "if we had (never/not)", "had we not", "if we hadn't", "what would have happened if".
  - **Exclusion filter:** "without / excluding / except / minus X" next to a metric. It is routed to `get_snapshot` with `exclude_campaign_ids` and never uses the template.
  - **Unsure:** both policies are described to the model and the model decides. No template is substituted.
  - **Plain:** everything else.
- **Multi-part questions.** Each part must be addressed: named owners mentioned, the full campaign list for "which campaigns does X own", and a figure where one is asked for. An answer that misses a part is regenerated once. The regenerated answer is kept, never swapped for a template.
- **Excluded campaigns.** `get_snapshot` with exclusions now also returns `totals_without_excluded` (for example, visitors 2,050 → 1,710 without Paid Social) and the excluded campaigns' own rows.
- **Self-computed people counts.** These are now checked like ₹ figures: they must be in the tool results or a difference of two counts in the answer.
  - This was found when a test-21 answer stated "1,850 visitors excluding Community Groups"; the correct figure is 2,050 − 165 = 1,885.
  - The first test-14 run stated "2,390 → 2,050", which is the total plus Paid Social, read wrongly.

**Live tests** (one run each, as requested; no other tests re-run)

| Test | Build | Result | Latency | Notes |
|---|---|---|---|---|
| 20 | `5f9b932` | ✅ pass | 4.0 s | "Nisha Rao owns Creator Partners (C03) and Community Groups (C07)"; without Community Groups: ₹59,000 ÷ 175 = ₹337. `get_snapshot` with `exclude_campaign_ids:["C07"]`. No template. |
| 21 | `5f9b932` | ✅ pass | 19.8 s | "Community Groups has 165 first-touch-attributed visitors; … between 0 and 165"; 2027 geo holdout. Also contained the wrong "1,850" count; the count check added afterwards now catches it. Not re-run. |
| 14 | `4aad5f2` | ✅ checks pass | 8.2 s | Template wording correct, but it said "2,390 → 2,050" (wrong). That led to the `totals_without_excluded` fix. |
| 14 (re-run) | `3973106` | ✅ pass | 15.4 s | "Paid Social has 340 first-touch-attributed visitors; … between 0 and 340"; visitors 2,050 → 1,710 without Paid Social. One regeneration: ₹93,000 was flagged because the excluded campaign's row was missing from the result (fixed in `facc2db`). |

**Data restored:** 0 edited rows, 0 audit entries since the reset, 2,050 visitors, ₹2,74,000.

## 11. Known limitations

- **Attribution is observational.** Campaigns are credited by first touch and there was no holdout in 2025, so channel and email effects are associations. The 2027 plan builds holdouts into B2, B4 and B5.
- **The plan is conservative.** The 2027 model scales 2025 channel economics from a fictional city and adds no Mumbai market-size uplift. The elasticities, floors and squad rate are assumptions.
- **The projection under-predicts late surges.** It is a run-rate forecast, and 2025 registrations accelerated near the event.
- **B1–B5 bet metrics can't be measured on 2025 data.** They are defined as 2027 live-tracking rules.
- **No authentication.** The demo is shared, so any reviewer can edit. Edits are logged and "Restore original 2025 data" resets them.
- **The Gemini key is on the free tier.**
  - Flash-Lite has a per-minute request cap, and the 3.6 / 3.8 Flash fallbacks are capped at 20 requests a day each.
  - Under heavy use, answers slow down while the Copilot waits Gemini's own retry time.
  - If every model is capped, a figures-only answer from the engine is shown.
  - Enabling billing on the key (Tier 1) removes these limits.
- **Copilot wording depends on Gemini.** Numbers are always computed by tools, but phrasing varies. Under heavy Gemini load the Copilot falls back to backup models, then to a figures-only answer.
- **Some data doesn't exist,** for example demographics, colleges, cash receipts and creative. The Copilot says so instead of estimating.
