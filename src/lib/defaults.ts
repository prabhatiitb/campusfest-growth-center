// Default decision rules (Slide 3) and 2027 plan scenario (Slides 1–2). Both are editable in the app.

const T = (o: any) => ({ min_sample: 0, bet: null, measurable_in_2025: true, action_scale: null, action_change: null, action_stop: null, rationale: null, ...o });

export const DEFAULT_THRESHOLDS = [
  // ---- channel rules, measurable on the 2025 data ----
  T({ id: "ch_cost_per_hil", label: "₹ per high-intent lead", metric: "cost_per_high_intent_lead", scope: "channel", direction: "lower_better",
    green: 110, red: 200, min_sample: 50, unit: "INR", bet: "Spend gate",
    action_scale: "Scale: release reserve budget to this channel", action_change: "Change: fix targeting/creative; re-read next week",
    action_stop: "Stop: cut to retargeting only and move budget to green channels",
    rationale: "2025 back-test: trust channels never exceeded ₹133 per high-intent lead; paid social and creators never went below ₹250. ₹200 sits in that gap." }),
  T({ id: "ch_intent_rate", label: "Intent rate of confirmed registrants", metric: "intent_rate_confirmed", scope: "channel", direction: "higher_better",
    green: 0.6, red: 0.4, min_sample: 50, unit: "ratio", bet: "Show-up proxy",
    action_scale: "Scale: high-quality leads — likely 81–92% show-up", action_change: "Change: add intent prompts (brochure, Q&A) before confirming",
    action_stop: "Stop buying volume here: low-intent leads showed up ~60% in 2025",
    rationale: "Confirmed people with a brochure download or question showed up 82% vs 70% without. Channels ≥60% intent had 81–92% show-up; <40% had ~60%." }),
  T({ id: "ch_cancel_rate", label: "Cancellation rate", metric: "cancel_rate", scope: "channel", direction: "lower_better",
    green: 0.06, red: 0.1, min_sample: 50, unit: "ratio", bet: "B4",
    action_scale: "Healthy commitment", action_change: "Change: add RSVP reconfirmation and travel info", action_stop: "Stop: audit lead quality; pause acquisition",
    rationale: "Peer channels cancelled 5–8% in 2025; paid social 10.4%, creators 11.7%." }),
  T({ id: "ch_form_completion", label: "Form completion (registered ÷ identified form starters)", metric: "form_completion", scope: "channel", direction: "higher_better",
    green: 0.85, red: 0.75, min_sample: 50, unit: "ratio", bet: "B4",
    action_scale: "Roll out the current form", action_change: "Change: shorten the form, add autofill", action_stop: "Stop: A/B test a new form immediately",
    rationale: "85% is the level partnerships and referrals already reach." }),
  T({ id: "ch_cost_per_visitor", label: "₹ per verified visitor (after gates open)", metric: "cost_per_visitor", scope: "channel", direction: "lower_better",
    green: 110, red: 150, min_sample: 50, unit: "INR", bet: "Spend gate",
    action_scale: "Fund more next edition", action_change: "Keep, but fix conversion", action_stop: "Cut next edition (fails the ₹150 gate)",
    rationale: "2025 average was ₹134 per verified visitor; the ₹150 gate is what cuts paid social and creators." }),
  // ---- portfolio rules ----
  T({ id: "pf_budget_pacing", label: "Budget pacing gap (% budget spent − % registration goal reached)", metric: "budget_pacing_gap", scope: "portfolio", direction: "lower_better",
    green: 10, red: 20, min_sample: 1, unit: "pts", bet: "Guardrail",
    action_scale: "On pace", action_change: "Change: slow spend until registrations catch up", action_stop: "Stop: freeze new spend, re-forecast",
    rationale: "Spend should not run far ahead of results. On 15 Mar 2025: 63% of budget spent vs 49% of the registration goal (+14 pts)." }),
  T({ id: "pf_visitor_projection", label: "Projected visitors ÷ visitor goal", metric: "visitor_projection_vs_goal", scope: "portfolio", direction: "higher_better",
    green: 0.95, red: 0.8, min_sample: 1, unit: "ratio", bet: "Guardrail",
    action_scale: "On track", action_change: "Change: reallocate reserve to green channels", action_stop: "Stop & escalate: re-forecast and cut red channels",
    rationale: "Projection uses only data available on the selected date: confirmed × intent-based show-up + run-rate forecast + walk-ins." }),
  T({ id: "pf_opt_out", label: "Opt-out rate among nurtured people", metric: "opt_out_rate", scope: "portfolio", direction: "lower_better",
    green: 0.05, red: 0.1, min_sample: 100, unit: "ratio", bet: "B4",
    action_scale: "Messaging welcome", action_change: "Change: cut message frequency", action_stop: "Stop: halve frequency, switch to utility messages only",
    rationale: "2025 nurture emails had a 16% opt-out rate and no effect on show-up." }),
  // ---- 2027 bet rules: tracked live in 2027, not present in the 2025 dataset ----
  T({ id: "b1_captain_active", label: "B1 · % of captains with ≥10 leads by week 3", metric: "captain_active_share", scope: "portfolio", direction: "higher_better", green: 0.6, red: 0.4, unit: "ratio", bet: "B1", measurable_in_2025: false,
    action_scale: "Release reserve; add a 20-college wave 3", action_change: "Replace bottom-quartile captains", action_stop: "Freeze new colleges" }),
  T({ id: "b2_k_factor", label: "B2 · Friends registered per 100 confirmed (k)", metric: "squad_k", scope: "portfolio", direction: "higher_better", green: 10, red: 5, unit: "per 100", bet: "B2", measurable_in_2025: false,
    action_scale: "Roll out to all; add a 5-friend tier", action_change: "New reward or share copy; retest 1 week", action_stop: "Kill the loop; keep pay-per-check-in referrals" }),
  T({ id: "b3_sponsor_committed", label: "B3 · Sponsor money committed by 21 Dec", metric: "sponsor_committed", scope: "portfolio", direction: "higher_better", green: 100000, red: 40000, unit: "INR", bet: "B3", measurable_in_2025: false,
    action_scale: "Expand to 20 more colleges; pitch a 2nd sponsor", action_change: "Focus on top-10 colleges; ask in-kind transport", action_stop: "Drop B3; re-forecast stretch to ~3,830" }),
  T({ id: "b4_reconfirm", label: "B4 · RSVP reconfirmation at T−7", metric: "reconfirm_rate", scope: "portfolio", direction: "higher_better", green: 0.85, red: 0.75, unit: "ratio", bet: "B4", measurable_in_2025: false,
    action_scale: "Roll out", action_change: "Extra travel-card nudge; confirm waitlist", action_stop: "Overbook from waitlist; alert ops" }),
  T({ id: "b5_queue", label: "B5 · Gate queue time (minutes)", metric: "queue_minutes", scope: "portfolio", direction: "lower_better", green: 10, red: 15, unit: "min", bet: "B5", measurable_in_2025: false,
    action_scale: "Extend station kiosks; push Day 2", action_change: "Open manual lane; stagger slots", action_stop: "Stop on-spot registration — safety first" }),
];

export const DEFAULT_SCENARIO = {
  // C01 Ambassadors · C02 Paid Social · C03 Creators · C04 College Partnerships · C05 Referrals · C06 Organic · C07 Community
  allocation: { C01: 57000, C02: 30000, C03: 10000, C04: 93000, C05: 57000, C06: 12000, C07: 41000 },
  sponsor: { C01: 30000, C04: 50000, C07: 20000 },
  elasticity: { C01: 0.85, C02: 0.6, C03: 0.6, C04: 0.85, C05: 0.85, C06: 0.5, C07: 0.85 },
  ops: { B4: 10000, B5: 15000 }, // Stretch-only operating costs: B4 show-up messaging ~₹10k, B5 fest-day conversion ~₹15k
  levers: { reg_floor: 0.85, showup_floor: 0.85, squad_rate: 0.08, walkin_rate_stretch: 0.1 },
  assumptions: { show_up_with_intent: 0.82, show_up_without_intent: 0.7, walk_in_rate: 0.065 },
  capacity: { venue_concurrent: 3000, peak_share: 0.54, day1_share: 0.7 },
};

export const SEED_TASKS = [
  { title: "Recruit wave-1 Campus Captains + partner clubs (60 colleges)", description: "B1. One paid captain + one partner club per college on the Western, Central and Harbour lines. Watch ₹ per high-intent lead (scale ≤ ₹110) and % captains with ≥10 leads by week 3 (≥60%).", owner_name: "Meera Iyer", due_date: "2026-12-14", status: "in_progress", priority: "high", bet: "B1", metric: "₹ per high-intent lead", created_by: "plan" },
  { title: "Close sponsor co-funding for campus activations (₹1L)", description: "B3. Pitch verified-student reach, not logo space. Stop rule: < ₹40k committed by 21 Dec → drop B3 and re-forecast stretch to ~3,830.", owner_name: "Kabir Shah", due_date: "2026-12-21", status: "todo", priority: "high", bet: "B3", metric: "Sponsor ₹ committed", created_by: "plan" },
  { title: "Ship Squad Pass + 60-second registration form", description: "B2 + B4 share one digital pass. A/B the squad link on 50% of confirmed registrants (~500 per arm); form completion target ≥85%.", owner_name: "Dev Malhotra", due_date: "2026-12-14", status: "todo", priority: "medium", bet: "B2", metric: "k per 100 confirmed", created_by: "plan" },
  { title: "Cut Paid Social to retargeting; set up geo holdout", description: "Spend gate. 2025: ₹274 per visitor, 59% show-up, ₹250 per high-intent lead by 15 Feb. Keep ₹30k for retargeting and test assist value with a holdout.", owner_name: "Arjun Verma", due_date: "2026-12-07", status: "todo", priority: "medium", bet: "Spend gate", metric: "₹ per high-intent lead", created_by: "plan" },
];
