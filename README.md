# CampusFest Growth Center

**RISA Growth APM case — Challenge A: Attendee Growth · Prabhat Kumar (23B0660), IIT Bombay**

A working command centre for an attendee-growth campaign: funnel and campaign analytics, an execution manager whose edits persist and recompute every chart, and an embedded **Growth Copilot** (Gemini) that answers only from live app data, diagnoses problems, recommends actions, drafts tasks for confirmation, and says when the data can't answer.

- **Live app:** `<add Vercel URL>`
- **Strategy deck:** `CampusFest_Growth_Strategy_Prabhat_23B0660.pdf` (3 slides)
- **Data:** the CampusFest 2025 attendee dataset supplied with the case, loaded unchanged (including its duplicate rows)

---

## 1. What the brief asks for → where it lives

| Brief requirement | In the app |
|---|---|
| Track funnel, campaign KPIs, targets vs actuals, conversions, budgets, projected outcomes | **Overview** (funnel, KPIs vs the target version active on the selected date, budget used, weekly trajectory, projection) · **Channels** (full per-campaign economics) |
| Diagnose: what works, what underperforms, bottlenecks, drivers | **Channels & diagnosis** (₹ per high-intent lead, intent rate, cancel rate, form completion, owner table, drill-down) · **Signals** panel (red/amber rules with sample sizes) |
| Support decisions: prioritise, allocate, scale/change/stop | Editable **decision rules** (Execution → Thresholds) evaluated live · **2027 Planner** (Base vs Stretch, what-if reallocation, capacity ceiling) |
| Manage campaigns, tasks, owners, deadlines; changes update analytics | **Execution**: tasks (CRUD), campaigns (owner/status/notes), daily marketing log (add/edit/delete spend), target versions, thresholds, registration status versions · every write is logged and bumps a data version, so every view and the Copilot recompute |
| AI chatbot grounded in live data, diagnoses, recommends, connects to execution with confirmation, handles uncertainty | **Growth Copilot** drawer on every page (details in §6) |
| Keep the original data available for chatbot testing | Original tables are stored as supplied (duplicates included); analytics read de-duplicated views; **Data & rules → Restore original data** resets any edits |

## 2. Architecture

```
Next.js 15 (App Router, React 19, Tailwind 4, Recharts)
 ├─ /src/app/*                pages: Overview · Channels · 2027 Planner · Execution · Data & rules
 ├─ /src/components/copilot   chat drawer, tool trace, draft-task cards with Confirm/Discard
 ├─ /src/app/api/[...path]    one route handler: analytics, CRUD, reset, copilot
 ├─ /src/lib/engine.ts        pure point-in-time metrics engine (unit-tested)
 ├─ /src/lib/service.ts       queries, CRUD with validation, read-only SQL guard
 ├─ /src/lib/copilot.ts       Gemini function-calling loop + 12 tools + system prompt
 └─ /src/lib/db.ts            Postgres (Neon/Supabase via DATABASE_URL) or embedded PGlite locally;
                              auto-creates schema, seeds the original data, caches per data version
Postgres: original tables (+ origin column) · v_* de-duplicated views · registration_status_as_of(ts)
          · tasks · thresholds · plan_scenario · audit_log · app_meta(data_version)
```

**Why the metrics are computed in code rather than by the model:** an LLM doing arithmetic on raw rows is where these dashboards fail ("changed data, calculations"). Every number comes from the same tested engine that drives the charts. Gemini only chooses which tools to call, then reasons and writes.

## 3. Data hygiene (rules from the dataset's Read-me)

| Rule | Implementation |
|---|---|
| A selected date = end of that day in Asia/Kolkata | `endOfDay(d) = d T23:59:59.999+05:30`; every metric filters `t <= asOf` |
| Exact import-retry copies repeat with the same stable ID | Views `SELECT DISTINCT ON (id)`: 2 `activity_id`, 4 `history_id`, 20 `event_id` duplicates removed |
| Names can repeat; IDs identify | All joins and counts use `person_id`, `registration_id`, `campaign_id` |
| Only external people count toward targets | `person_type = 'external'` (excludes 40 internal, 10 staff, 10 test) |
| Latest eligible full-state version per entity | Status = last history version on/before the date (same-instant tie → the version added later) |
| A new registration or status version is not a new person | Visitors and registrations counted by distinct person/registration |
| Only admitted + verified check-ins are attendance | Visitor = external person with ≥ 1 admitted + verified check-in; walk-ins count |
| Platform counts are anonymous | Impressions, clicks, reach, sessions and form starts are shown separately and never summed into people |
| No later outcome in an earlier snapshot | Show-up and cost per visitor appear only once gates open; the projection uses only data on/before the date |
| Targets and budget change over time | The target version active on the selected date is used (launch plan until 15 Mar, revised plan after) |

**Verified totals (end of history, 20 Apr 2025):** 3,625 identified external people · 2,800 registrations · 2,500 confirmed · **2,050 unique verified visitors** (1,925 registered + 125 walk-ins) · 3,250 verified admissions · ₹2,74,000 net spend.

## 4. Metric definitions & calculations

| Metric | Definition |
|---|---|
| High-intent lead | Identified external person (credited to their first campaign) with a brochure download or a question submitted by the date |
| ₹ per high-intent lead | Channel spend to date ÷ high-intent leads to date |
| Intent rate of confirmed | Confirmed registrants with an intent action ÷ confirmed registrants (show-up proxy before the event: 82% vs 70% show-up in 2025) |
| Form completion | Registered ÷ identified people who started the form ≥ 14 days earlier (14 days = the longest sign-up→registration lag in 2025; avoids penalising late converters) |
| Cancel rate | Registrations whose status on the date is `cancelled` ÷ registrations |
| Show-up | Visitors from the channel ÷ confirmed (after gates open) |
| Budget pacing gap | % of active budget spent − % of active registration goal reached (15 Mar 2025: 63% − 49% = +14 pts) |
| Projection (pre-event) | Confirmed × intent-based show-up (0.82 / 0.70) + (last-14-day registration run-rate × weeks left × confirm rate × average show-up), × (1 + walk-in rate 6.5%). Deliberately conservative: 2025 registrations accelerated near the event |

**Why ₹ per high-intent lead is the headline early signal.** On 15 Mar 2025, cost per registration ranked Paid Social (₹122) level with College Partnerships (₹123), yet their final cost per visitor was ₹274 vs ₹81: partnerships register late. Cost per high-intent lead separated them from week 4 (Paid ₹250 on 15 Feb vs ₹64–133 for every trust channel) and stayed separated. With the ₹200 stop rule live, ₹1.13L of paid and creator spend after 15 Feb would have been flagged.

### 2027 plan model (Planner page and deck)
For each channel *c*, from the 2025 data (recomputed live, so edits flow through):
`identified_c = identified2025_c × (spend_c ÷ spend2025_c) ^ e_c`, then the channel's own 2025 rates for registered, confirmed and visited.
- Elasticity `e` [assumption]: 0.85 for peer channels (many untouched colleges), 0.6 for paid (audience saturates), 0.5 for organic (limited by search demand). Sensitivity: Base 2,850–3,400, Stretch 4,100–5,150.
- **Base** = ₹3L reallocated (Partnerships 93k, Captains 57k, Referrals 57k, Community 41k, Organic 12k, Paid 30k, Creators 10k), 2025 rates, walk-ins 6.5% → **3,158**.
- **Stretch** = Base + ₹1L sponsor money (B3) + registration and show-up floors of 85% (B4) + squad loop 8% of non-referral confirmed × 86% show-up (B2) + walk-ins 10% (B5) → **4,679**.
- Capacity ceiling = 3,000 inside at once ÷ 0.54 (peak share with 4-hour dwell, from 2025 check-in times) ÷ 0.70 (Day-1 share) ≈ **7,937**.

## 5. Prioritisation & decision rules
- **RICE** = (Reach × Impact = extra verified visitors from the model) × Confidence (0.9 proven in 2025 · 0.6 mechanism seen · 0.5 new) ÷ Effort (person-weeks) [assumption], with a gate of **≤ ₹150 per extra visitor**. A target-coverage check keeps B1 as a double-down despite its 4th-place RICE score: it's the only bet big enough to close the gap.
- **Thresholds** (Execution → Thresholds, editable): ₹ per high-intent lead (green ≤ 110, red > 200, ≥ 50 leads), intent rate (≥ 60% / < 40%), cancel rate (≤ 6% / > 10%), form completion (≥ 85% / < 75%), ₹ per visitor (≤ 110 / > 150), budget pacing (≤ +10 / > +20 pts), projection vs goal (≥ 95% / < 80%), opt-out rate (≤ 5% / > 10%). The bet rules B1–B5 (captain activation, k-factor, sponsor ₹, reconfirmation, queue time) are listed as "tracked live in 2027", because the 2025 dataset has no such fields.

## 6. Growth Copilot
- **Model:** Gemini (default `gemini-3.8-flash`, configurable with `GEMINI_MODEL`) through the REST `generateContent` API with function calling. The key stays server-side.
- **Tools (12):** `get_overview`, `get_channel_metrics`, `get_owner_metrics`, `get_signals`, `get_timeseries`, `simulate_plan`, `list_tasks`, `list_campaigns`, `recent_changes` (audit log), `run_readonly_sql`, `get_data_dictionary`, `draft_task`.
- **Grounding:** the system prompt carries the selected date and page and the counting rules, and requires a tool call for every number. Answers cite the tool and date, separate evidence from interpretation, flag small samples (< 50), and avoid post-event metrics before the event.
- **Insight → action:** `draft_task` never writes. The UI renders a draft card (editable owner, due date, priority) with **Confirm & create task**; only that click saves (marked `created_by = copilot`). The tool trace ("Data used") is shown under every answer.
- **Read-only SQL guard:** a single SELECT/WITH only, blocked keywords, raw duplicate tables refused (de-duplicated views only), `READ ONLY` transaction, 5 s timeout, 200 rows max.
- **Refusals:** the prompt and `get_data_dictionary` list what the data does not contain: bank receipts and cash collected, social content metrics (watch time etc.), demographics (age, college, locality), causal or incremental impact, unique people from platform counts, external market facts, ticket prices, dwell time. The Copilot says "the data in this app can't answer that" and offers the closest supported metric.
- **Multi-turn:** the last 12 turns are sent as history; follow-ups re-query numbers instead of reusing stale ones.

## 7. Testing
- `npm test` (engine on embedded Postgres): 20 checks against an independent Python analysis: 2,050 visitors, 125 walk-ins, 3,625 identified, 2,800 registrations, 2,500 confirmed, ₹2,74,000 spend, 3,250 admissions, Paid Social ₹273.5 per visitor, Partnerships 91.7% show-up, active target switch on 15 Mar, ₹250 / ₹97 per high-intent lead on 15 Feb, ₹122 / ₹123 per registration on 15 Mar, plan Base 3,158 / Stretch 4,679 / ceiling 7,937.
- `npx tsx tests/copilot.ts`: tools return correct as-of values; SQL guard blocks DELETE, multiple statements, raw tables, writes inside CTEs and `pg_sleep`; `draft_task` doesn't save; a simulated Gemini conversation (tool → tool → answer) checks thought-signature echo, function responses, history and the no-key message.
- End-to-end on a running build: adding ₹50,000 of Paid Social spend on 10 Feb moved its ₹/lead from ₹250 to ₹771 at 15 Feb; target, threshold, campaign, task and registration-status edits recompute signals; validation rejects bad input; the audit log records every write.

## 8. Setup
**Local:** `npm install` → `npm run dev` (no database needed: embedded Postgres in `./.pglite`, seeded on first request). Add `GEMINI_API_KEY` to `.env.local` to enable the Copilot.

**Deploy (Vercel + Neon, free):**
1. Import this GitHub repo in Vercel (framework auto-detected).
2. Vercel → Storage → Create Database → **Neon** (Postgres) → connect to the project (adds `DATABASE_URL`).
3. Settings → Environment Variables → add `GEMINI_API_KEY` (from Google AI Studio) → Redeploy.
4. Open the URL: the first request creates the schema and seeds the original data (a few seconds).

Supabase also works: set `DATABASE_URL` to its pooled connection string.

## 9. Assumptions (all labelled [A] in the deck)
Channel elasticities · confidence grades and effort (person-weeks) · venue capacity of 3,000 inside at once · 50% of MU enrolment within a 75-minute commute and 120 covered colleges · sponsor co-funding of ₹1L · squad loop at 8% · ops costs (B4 ~₹10k from Meta's ₹0.115 utility rate + provider markup; B5 ~₹15k) · intent-based show-up of 0.82 / 0.70 (calibrated on 2025, the prior edition).

## 10. Limitations
- The dataset's city is fictional; the 2027 model scales 2025 channel economics and adds no Mumbai market-size uplift, so it leans conservative.
- Attribution is first-campaign and observational; paid channels may assist peer conversions (hence "cut, don't kill", plus a geo-holdout test).
- The projection is a run-rate forecast and under-predicts late surges; it's labelled as such.
- B1–B5 bet metrics cannot be measured on 2025 data; they are listed as 2027 live-tracking rules.
- No authentication: the demo is open, so anyone can edit (the reset button restores the original data).
- Copilot quality depends on the Gemini model and quota; numbers are always tool-computed, but wording can vary.

## 11. Tools used
Next.js 15, React 19, Tailwind CSS 4, Recharts, `postgres` (porsager), PGlite (embedded Postgres for local and tests), Neon Postgres via Vercel, Google Gemini API, Python/pandas (independent verification of every headline number), Playwright (UI screenshots). AI assistance: Claude helped with analysis, code and writing; all numbers were verified against the dataset with independent scripts and automated tests.
