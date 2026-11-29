// Point-in-time metrics engine. Pure functions over de-duplicated rows.
// Rules (from the dataset Read me): a selected date = end of that day in Asia/Kolkata; only records
// on/before that instant count; latest full-state version per registration; people are counted by
// person_id; only person_type = 'external' counts toward targets; a visitor is an external person
// with >= 1 admitted + verified check-in.

export type Campaign = {
  campaign_id: string; campaign_name: string; channel: string; owner_name: string; owner_id: string;
  status: string; target_audience: string; objective: string; planned_start_at: number; planned_end_at: number;
};
export type Spend = { activity_id: string; date: string; t: number; campaign_id: string; impressions: number; clicks: number; reach: number; sessions: number; reg_starts: number; spend: number; origin: string };
export type Person = { person_id: string; type: string; first_seen: number; touch: string; campaign_id: string | null; owner_id: string | null };
export type Interaction = { interaction_id: string; person_id: string; campaign_id: string | null; t: number; type: string };
export type Registration = { registration_id: string; person_id: string; campaign_id: string; owner_id: string; t: number };
export type HistoryRow = { history_id: string; registration_id: string; person_id: string; campaign_id: string; t: number; status: string; seq: number };
export type Checkin = { event_id: string; person_id: string; registration_id: string | null; campaign_id: string | null; t: number; result: string; verification: string; source: string };
export type Target = { effective: number; identified_goal: number; registration_goal: number; visitors_goal: number; budget: number; version: string; row_id: number };
export type EventInfo = { name: string; starts: number; ends: number; history_start: string; history_end: string };

export type Dataset = {
  event: EventInfo; targets: Target[]; campaigns: Campaign[]; spend: Spend[]; people: Person[];
  interactions: Interaction[]; registrations: Registration[]; history: HistoryRow[]; checkins: Checkin[];
  raw_counts: Record<string, { rows: number; unique: number }>;
};

export const IST_OFFSET = "+05:30";
export const endOfDay = (d: string) => Date.parse(`${d}T23:59:59.999${IST_OFFSET}`);
export const dayOf = (ms: number) => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 10);
const INTENT = new Set(["brochure_download", "event_question_submitted"]);
const r1 = (x: number) => Math.round(x * 10) / 10;
const div = (a: number, b: number) => (b > 0 ? a / b : null);

// ---------- Indexed view of a dataset (built once per data version) ----------
export type Index = ReturnType<typeof buildIndex>;
export function buildIndex(ds: Dataset) {
  const personById = new Map(ds.people.map((p) => [p.person_id, p]));
  const isExternal = (pid: string) => personById.get(pid)?.type === "external";
  const firstOf = (type: (t: string) => boolean) => {
    const m = new Map<string, number>();
    for (const i of ds.interactions) if (type(i.type)) { const c = m.get(i.person_id); if (c === undefined || i.t < c) m.set(i.person_id, i.t); }
    return m;
  };
  const intentFirst = firstOf((t) => INTENT.has(t));
  const regStartFirst = firstOf((t) => t === "registration_start");
  const optOutFirst = firstOf((t) => t === "opted_out");
  const nurturedFirst = firstOf((t) => t === "nurture_email_sent");
  const regs = ds.registrations.filter((r) => isExternal(r.person_id));
  const regByPerson = new Map<string, Registration>();
  for (const r of regs) { const c = regByPerson.get(r.person_id); if (!c || r.t < c.t) regByPerson.set(r.person_id, r); }
  const histByReg = new Map<string, HistoryRow[]>();
  for (const h of ds.history) { if (!histByReg.has(h.registration_id)) histByReg.set(h.registration_id, []); histByReg.get(h.registration_id)!.push(h); }
  // ties at the same instant: the version inserted later wins (app edits are appended after the source rows)
  for (const arr of histByReg.values()) arr.sort((a, b) => a.t - b.t || a.seq - b.seq);
  const verified = ds.checkins.filter((c) => c.result === "admitted" && c.verification === "verified" && isExternal(c.person_id)).sort((a, b) => a.t - b.t);
  const visitFirst = new Map<string, Checkin>();
  for (const c of verified) if (!visitFirst.has(c.person_id)) visitFirst.set(c.person_id, c);
  const campaignById = new Map(ds.campaigns.map((c) => [c.campaign_id, c]));
  const eventsByPerson = new Map<string, Interaction[]>();
  for (const i of ds.interactions) { if (!eventsByPerson.has(i.person_id)) eventsByPerson.set(i.person_id, []); eventsByPerson.get(i.person_id)!.push(i); }
  return { eventsByPerson, ds, personById, isExternal, intentFirst, regStartFirst, optOutFirst, nurturedFirst, regs, regByPerson, histByReg, verified, visitFirst, campaignById };
}

export function statusAsOf(ix: Index, registration_id: string, asOf: number): string | null {
  const arr = ix.histByReg.get(registration_id);
  if (!arr) return null;
  let s: string | null = null;
  for (const h of arr) { if (h.t <= asOf) s = h.status; else break; }
  return s;
}

export function activeTarget(ds: Dataset, asOf: number): Target | null {
  const t = ds.targets.filter((x) => x.effective <= asOf).sort((a, b) => a.effective - b.effective || a.row_id - b.row_id);
  return t.length ? t[t.length - 1] : null;
}

// ---------- Funnel metrics for one slice ----------
export type SliceMetrics = {
  spend: number; impressions: number; clicks: number; landing_sessions: number; anon_registration_starts: number;
  identified: number; high_intent_leads: number; form_starters: number; registrations: number;
  status: { confirmed: number; cancelled: number; waitlisted: number; interested: number; no_status: number };
  confirmed_with_intent: number; visitors: number; confirmed_visited: number; nurtured: number; opted_out: number;
  cost_per_identified: number | null; cost_per_high_intent_lead: number | null; cost_per_registration: number | null;
  cost_per_confirmed: number | null; cost_per_visitor: number | null;
  identified_to_registered: number | null; form_completion: number | null; confirm_rate: number | null;
  cancel_rate: number | null; intent_rate_confirmed: number | null; show_up_rate: number | null; opt_out_rate: number | null;
};

function emptySlice(): SliceMetrics {
  return { spend: 0, impressions: 0, clicks: 0, landing_sessions: 0, anon_registration_starts: 0, identified: 0, high_intent_leads: 0,
    form_starters: 0, registrations: 0, status: { confirmed: 0, cancelled: 0, waitlisted: 0, interested: 0, no_status: 0 },
    confirmed_with_intent: 0, visitors: 0, confirmed_visited: 0, nurtured: 0, opted_out: 0, cost_per_identified: null, cost_per_high_intent_lead: null,
    cost_per_registration: null, cost_per_confirmed: null, cost_per_visitor: null, identified_to_registered: null, form_completion: null,
    confirm_rate: null, cancel_rate: null, intent_rate_confirmed: null, show_up_rate: null, opt_out_rate: null };
}

function finish(m: SliceMetrics, postEvent: boolean) {
  const c = m.status.confirmed;
  m.cost_per_identified = div(m.spend, m.identified);
  m.cost_per_high_intent_lead = div(m.spend, m.high_intent_leads);
  m.cost_per_registration = div(m.spend, m.registrations);
  m.cost_per_confirmed = div(m.spend, c);
  m.cost_per_visitor = postEvent ? div(m.spend, m.visitors) : null;
  m.identified_to_registered = div(m.registrations, m.identified);
  m.confirm_rate = div(c, m.registrations);
  m.cancel_rate = div(m.status.cancelled, m.registrations);
  m.intent_rate_confirmed = div(m.confirmed_with_intent, c);
  // show-up = confirmed registrants who visited ÷ confirmed (walk-ins and non-confirmed visitors excluded)
  m.show_up_rate = postEvent ? div(m.confirmed_visited, c) : null;
  m.opt_out_rate = div(m.opted_out, m.nurtured);
  return m;
}

export type Snapshot = ReturnType<typeof snapshot>;
export function snapshot(ix: Index, asOfDay: string) {
  const ds = ix.ds;
  const asOf = endOfDay(asOfDay);
  const phase = asOf < ds.event.starts ? "pre_event" : asOf <= ds.event.ends ? "during_event" : "post_event";
  const postEvent = asOf >= ds.event.starts; // show-up only meaningful once gates opened
  const byC = new Map<string, SliceMetrics>();
  const slice = (id: string) => { if (!byC.has(id)) byC.set(id, emptySlice()); return byC.get(id)!; };
  for (const c of ds.campaigns) slice(c.campaign_id);
  const total = emptySlice();
  const add = (id: string | null, f: (m: SliceMetrics) => void) => { f(total); if (id) f(slice(id)); };

  for (const s of ds.spend) if (s.t <= asOf) add(s.campaign_id, (m) => { m.spend += s.spend; m.impressions += s.impressions; m.clicks += s.clicks; m.landing_sessions += s.sessions; m.anon_registration_starts += s.reg_starts; });

  let walkInIdentified = 0;
  for (const p of ds.people) {
    if (p.type !== "external" || p.first_seen > asOf) continue;
    if (!p.campaign_id) { walkInIdentified++; total.identified++; continue; }
    add(p.campaign_id, (m) => {
      m.identified++;
      const it = ix.intentFirst.get(p.person_id); if (it !== undefined && it <= asOf) m.high_intent_leads++;
      const rs = ix.regStartFirst.get(p.person_id); if (rs !== undefined && rs <= asOf) { m.form_starters++; }
      const nu = ix.nurturedFirst.get(p.person_id); if (nu !== undefined && nu <= asOf) m.nurtured++;
      const oo = ix.optOutFirst.get(p.person_id); if (oo !== undefined && oo <= asOf) m.opted_out++;
    });
  }
  // form completion: of identified people who started the form, how many registered (by asOf)
  const formDone = new Map<string, number>(); let formDoneTotal = 0;
  const matured = new Map<string, number>(); let maturedTotal = 0; const MATURITY = 14 * 86400e3; // 2025 max sign-up→registration lag: 14 days
  for (const p of ds.people) {
    if (p.type !== "external" || p.first_seen > asOf || !p.campaign_id) continue;
    const rs = ix.regStartFirst.get(p.person_id); if (rs === undefined || rs > asOf - MATURITY) continue;
    matured.set(p.campaign_id, (matured.get(p.campaign_id) || 0) + 1); maturedTotal++;
    const r = ix.regByPerson.get(p.person_id);
    if (r && r.t <= asOf) { formDone.set(p.campaign_id, (formDone.get(p.campaign_id) || 0) + 1); formDoneTotal++; }
  }

  for (const r of ix.regs) {
    if (r.t > asOf) continue;
    const st = statusAsOf(ix, r.registration_id, asOf);
    add(r.campaign_id, (m) => {
      m.registrations++;
      if (st === "confirmed" || st === "cancelled" || st === "waitlisted" || st === "interested") m.status[st]++; else m.status.no_status++;
      if (st === "confirmed") { const it = ix.intentFirst.get(r.person_id); if (it !== undefined && it <= asOf) m.confirmed_with_intent++; }
    });
  }

  let walkInVisitors = 0, admissions = 0;
  const visitorsByDay = new Map<string, Set<string>>();
  for (const c of ix.verified) {
    if (c.t > asOf) break;
    admissions++;
    const d = dayOf(c.t); if (!visitorsByDay.has(d)) visitorsByDay.set(d, new Set()); visitorsByDay.get(d)!.add(c.person_id);
  }
  for (const [pid, c] of ix.visitFirst) {
    if (c.t > asOf) continue;
    const reg = ix.regByPerson.get(pid);
    if (reg) { const conf = reg.t <= asOf && statusAsOf(ix, reg.registration_id, asOf) === "confirmed"; add(reg.campaign_id, (m) => { m.visitors++; if (conf) m.confirmed_visited++; }); }
    else { walkInVisitors++; total.visitors++; }
  }

  const campaigns = ds.campaigns.map((c) => {
    const m = finish(byC.get(c.campaign_id)!, postEvent);
    m.form_completion = div(formDone.get(c.campaign_id) || 0, matured.get(c.campaign_id) || 0); (m as any).form_starters_matured = matured.get(c.campaign_id) || 0;
    return { campaign_id: c.campaign_id, campaign_name: c.campaign_name, channel: c.channel, owner_name: c.owner_name, owner_id: c.owner_id, campaign_status: c.status, ...m };
  });
  finish(total, postEvent);
  total.form_completion = div(formDoneTotal, maturedTotal); (total as any).form_starters_matured = maturedTotal;
  const owners = aggregateOwners(campaigns, postEvent);
  const tgt = activeTarget(ds, asOf);
  const daysUntilEvent = Math.max(0, (ds.event.starts - asOf) / 86400e3);
  return {
    as_of: asOfDay, as_of_instant: new Date(asOf).toISOString(), phase,
    target: tgt, event: ds.event, days_until_event: r1(daysUntilEvent),
    totals: { ...total, walk_in_identified: walkInIdentified, walk_in_visitors: walkInVisitors, verified_admissions: admissions,
      visitors_by_day: Object.fromEntries([...visitorsByDay].map(([d, s]) => [d, s.size])) },
    campaigns,
    owners,
  };
}

// ---------- Attendance by festival day (external people, admitted + verified check-ins, IST days) ----------
export function attendanceByDay(ix: Index, asOfDay: string) {
  const asOf = endOfDay(asOfDay);
  const byDay = new Map<string, Set<string>>(); const seen = new Set<string>(); const firstTime = new Map<string, number>();
  for (const c of ix.verified) { // sorted by time
    if (c.t > asOf) break;
    const d = dayOf(c.t);
    if (!byDay.has(d)) byDay.set(d, new Set());
    byDay.get(d)!.add(c.person_id);
    if (!seen.has(c.person_id)) { seen.add(c.person_id); firstTime.set(d, (firstTime.get(d) || 0) + 1); }
  }
  const days = [...byDay.keys()].sort();
  const count = new Map<string, number>();
  for (const s of byDay.values()) for (const p of s) count.set(p, (count.get(p) || 0) + 1);
  const walkIn = (p: string) => !ix.regByPerson.has(p);
  // partition of unique visitors by which days they came, each split registered vs walk-in (walk-in = no registration at all)
  const personDays = new Map<string, string[]>();
  for (const [d, set] of byDay) for (const p of set) { if (!personDays.has(p)) personDays.set(p, []); personDays.get(p)!.push(d); }
  const seg: Record<string, { total: number; registered: number; walk_in: number }> = {};
  for (const [p, ds] of personDays) {
    const key = ds.length === days.length && days.length > 1 ? "both_days" : ds.length === 1 ? `day${days.indexOf(ds[0]) + 1}_only` : `days_${ds.map((d) => days.indexOf(d) + 1).sort().join("_")}`;
    seg[key] ??= { total: 0, registered: 0, walk_in: 0 };
    seg[key].total++; if (walkIn(p)) seg[key].walk_in++; else seg[key].registered++;
  }
  const segSum = Object.values(seg).reduce((a, x) => a + x.total, 0);
  const walkSum = Object.values(seg).reduce((a, x) => a + x.walk_in, 0);
  const fmt = (n: number) => n.toLocaleString("en-IN");
  return {
    as_of: asOfDay,
    definition: "unique external people with ≥1 admitted + verified check-in on that IST calendar day",
    days: days.map((d, i) => ({ day: d, label: `Day ${i + 1}`, unique_visitors: byDay.get(d)!.size, first_time_visitors: firstTime.get(d) || 0,
      returning_from_earlier_day: byDay.get(d)!.size - (firstTime.get(d) || 0), walk_ins_seen_this_day: [...byDay.get(d)!].filter(walkIn).length })),
    walk_in_visitors_total_unique: [...seen].filter(walkIn).length,
    walk_in_note: "walk_ins_seen_this_day counts people on that day; a walk-in who came both days appears in both, so never add the days — use walk_in_visitors_total_unique.",
    visited_on_all_days: days.length > 1 ? [...count.values()].filter((n) => n === days.length).length : null,
    visited_on_exactly_one_day: [...count.values()].filter((n) => n === 1).length,
    total_unique_visitors: seen.size,
    answer_line: days.length > 1
      ? days.map((d, i) => i === 0 ? `Day 1 (${d}): ${byDay.get(d)!.size.toLocaleString("en-IN")} unique visitors` : `Day ${i + 1} (${d}): ${byDay.get(d)!.size.toLocaleString("en-IN")} (${(firstTime.get(d) || 0).toLocaleString("en-IN")} first-time, ${(byDay.get(d)!.size - (firstTime.get(d) || 0)).toLocaleString("en-IN")} returning)`).join(" · ") + ` · both days: ${[...count.values()].filter((n) => n === days.length).length.toLocaleString("en-IN")} · total unique: ${seen.size.toLocaleString("en-IN")} (of whom ${[...seen].filter(walkIn).length.toLocaleString("en-IN")} unique walk-ins)`
      : null,
    visitor_segments: seg,
    segments_line: days.length > 1
      ? Object.entries(seg).sort(([a], [b]) => (a === "both_days" ? 1 : b === "both_days" ? -1 : a.localeCompare(b))).map(([k, v]) => `${k === "both_days" ? "Both days" : k.replace(/^day(\d+)_only$/, "Day $1 only").replace(/_/g, " ")}: ${fmt(v.total)} (${fmt(v.registered)} registered, ${fmt(v.walk_in)} walk-ins)`).join(" · ") + ` · total ${fmt(segSum)} (${fmt(segSum - walkSum)} registered, ${fmt(walkSum)} walk-ins)`
      : null,
    consistency: { segments_sum: segSum, equals_total_unique: segSum === seen.size, walk_ins_sum: walkSum, equals_unique_walk_ins: walkSum === [...seen].filter(walkIn).length },
    check: days.length ? `sum of day uniques (${days.map((d) => byDay.get(d)!.size).join(" + ")}) − visitors on both days = total unique` : "event has not started",
  };
}

// ---------- Owner roll-up: same fields as a campaign, optionally excluding campaigns ----------
type CampaignRow = SliceMetrics & { campaign_id: string; campaign_name: string; owner_id: string; owner_name: string; form_starters_matured?: number };
const SUM_KEYS = ["spend", "impressions", "clicks", "landing_sessions", "anon_registration_starts", "identified", "high_intent_leads", "form_starters",
  "registrations", "confirmed_with_intent", "visitors", "confirmed_visited", "nurtured", "opted_out"] as const;
export function aggregateOwners(campaigns: CampaignRow[], postEvent: boolean, exclude: string[] = []) {
  const out = new Map<string, any>();
  for (const c of campaigns) {
    if (exclude.includes(c.campaign_id)) continue;
    let o = out.get(c.owner_id);
    if (!o) { o = { owner_id: c.owner_id, owner_name: c.owner_name, campaign_ids: [], campaigns: [], ...emptySlice(), _done: 0, form_starters_matured: 0 }; out.set(c.owner_id, o); }
    o.campaign_ids.push(c.campaign_id); o.campaigns.push(c.campaign_name);
    for (const k of SUM_KEYS) o[k] += c[k];
    for (const k of Object.keys(o.status) as (keyof SliceMetrics["status"])[]) o.status[k] += c.status[k];
    const m = c.form_starters_matured ?? 0; o.form_starters_matured += m; o._done += (c.form_completion ?? 0) * m;
  }
  return [...out.values()].map((o) => { finish(o, postEvent); o.form_completion = div(Math.round(o._done), o.form_starters_matured); delete o._done; return o as CampaignRow & { campaign_ids: string[]; campaigns: string[] }; });
}

// ---------- Engagement vs show-up (observational comparison, no causal claim) ----------
export function engagementVsShowup(ix: Index, asOfDay: string, eventType: string, campaignId?: string) {
  const asOf = endOfDay(asOfDay);
  const g = { exposed: { n: 0, visited: 0 }, not_exposed: { n: 0, visited: 0 } };
  for (const r of ix.regs) {
    if (r.t > asOf || ix.regByPerson.get(r.person_id) !== r) continue;
    if (campaignId && r.campaign_id !== campaignId) continue;
    if (statusAsOf(ix, r.registration_id, asOf) !== "confirmed") continue;
    const hit = (ix.eventsByPerson.get(r.person_id) || []).some((i) => i.type === eventType && i.t <= asOf);
    const v = ix.visitFirst.get(r.person_id);
    const b = hit ? g.exposed : g.not_exposed; b.n++; if (v && v.t <= asOf) b.visited++;
  }
  const postEvent = asOf >= ix.ds.event.starts;
  const rate = (b: { n: number; visited: number }) => (postEvent && b.n ? b.visited / b.n : null);
  return { as_of: asOfDay, population: "confirmed registrants (latest status on the date), first registration per person, external only", event_type: eventType, campaign_id: campaignId ?? null,
    exposed: { ...g.exposed, show_up_rate: rate(g.exposed) }, not_exposed: { ...g.not_exposed, show_up_rate: rate(g.not_exposed) },
    difference_pts: rate(g.exposed) !== null && rate(g.not_exposed) !== null ? (rate(g.exposed)! - rate(g.not_exposed)!) * 100 : null,
    randomised: false, holdout: false,
    design_note: "Observational: exposure was not randomly assigned and there was no holdout group in 2025, so this difference cannot be read as the effect of the exposure." };
}

// ---------- Projection to event day (no future data) ----------
export type Assumptions = { show_up_with_intent: number; show_up_without_intent: number; walk_in_rate: number };
export function projection(ix: Index, snap: Snapshot, a: Assumptions) {
  const asOf = endOfDay(snap.as_of);
  if (snap.phase !== "pre_event") {
    return { method: "actual (gates have opened)", projected_visitors: snap.totals.visitors, secured: snap.totals.visitors, forecast_new_registrations: 0, weekly_run_rate: 0 };
  }
  const t = snap.totals;
  // expected visitors from people already confirmed, using intent as the show-up signal
  const expectedSecured = t.confirmed_with_intent * a.show_up_with_intent + (t.status.confirmed - t.confirmed_with_intent) * a.show_up_without_intent;
  // forecast remaining registrations at the last-14-day run rate (conservative: 2025 registrations accelerated near the event)
  const recent = ix.regs.filter((r) => r.t <= asOf && r.t > asOf - 14 * 86400e3).length;
  const weekly = recent / 2;
  const weeksLeft = Math.max(0, (snap.event.starts - asOf) / (7 * 86400e3));
  const forecastRegs = weekly * weeksLeft;
  const confirmRate = t.confirm_rate ?? 0.89;
  const intentShare = t.intent_rate_confirmed ?? 0.5;
  const avgShow = intentShare * a.show_up_with_intent + (1 - intentShare) * a.show_up_without_intent;
  const fromForecast = forecastRegs * confirmRate * avgShow;
  const registered = expectedSecured + fromForecast;
  return {
    method: "confirmed × intent-based show-up + run-rate forecast of remaining registrations + walk-ins",
    secured: Math.round(expectedSecured), forecast_new_registrations: Math.round(forecastRegs), weekly_run_rate: r1(weekly),
    projected_visitors: Math.round(registered * (1 + a.walk_in_rate)),
  };
}

// ---------- Thresholds ----------
export type Threshold = { id: string; label: string; metric: string; scope: "channel" | "portfolio"; direction: "lower_better" | "higher_better";
  green: number; red: number; min_sample: number; unit: string; bet: string | null; measurable_in_2025: boolean;
  action_scale: string | null; action_change: string | null; action_stop: string | null; rationale: string | null };
export type Signal = { threshold_id: string; label: string; scope_id: string; scope_name: string; value: number | null; status: "green" | "amber" | "red" | "insufficient_data" | "not_measurable"; sample: number; unit: string; action: string | null; bet: string | null };

export function rate(th: Threshold, v: number): "green" | "amber" | "red" {
  if (th.direction === "lower_better") return v <= th.green ? "green" : v > th.red ? "red" : "amber";
  return v >= th.green ? "green" : v < th.red ? "red" : "amber";
}

const channelMetric: Record<string, (c: Snapshot["campaigns"][number]) => [number | null, number]> = {
  cost_per_high_intent_lead: (c) => [c.cost_per_high_intent_lead, c.high_intent_leads],
  intent_rate_confirmed: (c) => [c.intent_rate_confirmed, c.status.confirmed],
  cancel_rate: (c) => [c.cancel_rate, c.registrations],
  cost_per_visitor: (c) => [c.cost_per_visitor, c.visitors],
  form_completion: (c) => [c.form_completion, (c as any).form_starters_matured ?? 0],
};

export function evaluate(snap: Snapshot, ths: Threshold[], proj: ReturnType<typeof projection>): Signal[] {
  const out: Signal[] = [];
  const act = (th: Threshold, s: string) => (s === "green" ? th.action_scale : s === "amber" ? th.action_change : s === "red" ? th.action_stop : null);
  for (const th of ths) {
    if (!th.measurable_in_2025) { out.push({ threshold_id: th.id, label: th.label, scope_id: "plan", scope_name: "2027 live tracking", value: null, status: "not_measurable", sample: 0, unit: th.unit, action: null, bet: th.bet }); continue; }
    if (th.scope === "channel") {
      const f = channelMetric[th.metric]; if (!f) continue;
      for (const c of snap.campaigns) {
        const [v, n] = f(c);
        const status = v === null ? "insufficient_data" : n < th.min_sample ? "insufficient_data" : rate(th, v);
        out.push({ threshold_id: th.id, label: th.label, scope_id: c.campaign_id, scope_name: c.campaign_name, value: v, status, sample: n, unit: th.unit, action: act(th, status), bet: th.bet });
      }
    } else {
      let v: number | null = null, n = 0;
      const t = snap.totals, tgt = snap.target;
      if (th.metric === "budget_pacing_gap" && tgt) { v = 100 * (t.spend / tgt.budget - t.registrations / tgt.registration_goal); n = t.registrations; }
      if (th.metric === "visitor_projection_vs_goal" && tgt) { v = proj.projected_visitors / tgt.visitors_goal; n = t.registrations; }
      if (th.metric === "opt_out_rate") { v = t.opt_out_rate; n = t.nurtured; }
      if (th.metric === "budget_used" && tgt) { v = t.spend / tgt.budget; n = 1; }
      const status = v === null ? "insufficient_data" : n < th.min_sample ? "insufficient_data" : rate(th, v);
      out.push({ threshold_id: th.id, label: th.label, scope_id: "portfolio", scope_name: "All channels", value: v, status, sample: n, unit: th.unit, action: act(th, status), bet: th.bet });
    }
  }
  return out;
}

// ---------- Time series ----------
export function series(ix: Index, from: string, to: string, interval: "day" | "week", campaign_id?: string) {
  const pts: string[] = [];
  let d = new Date(`${from}T00:00:00Z`); const end = new Date(`${to}T00:00:00Z`);
  const step = interval === "day" ? 1 : 7;
  while (d <= end) { pts.push(d.toISOString().slice(0, 10)); d = new Date(d.getTime() + step * 86400e3); }
  if (pts[pts.length - 1] !== to) pts.push(to);
  let prev: { spend: number; registrations: number; identified: number; hil: number } | null = null;
  return pts.map((day) => {
    const s = snapshot(ix, day);
    const m = campaign_id ? s.campaigns.find((c) => c.campaign_id === campaign_id)! : s.totals;
    const cur = { spend: m.spend, registrations: m.registrations, identified: m.identified, hil: m.high_intent_leads };
    const row = {
      date: day, cumulative_spend: m.spend, cumulative_identified: m.identified, cumulative_high_intent_leads: m.high_intent_leads,
      cumulative_registrations: m.registrations, confirmed_now: m.status.confirmed, cancelled_now: m.status.cancelled, cumulative_visitors: m.visitors,
      period_spend: prev ? cur.spend - prev.spend : cur.spend, period_registrations: prev ? cur.registrations - prev.registrations : cur.registrations,
      period_identified: prev ? cur.identified - prev.identified : cur.identified,
      cost_per_high_intent_lead: m.cost_per_high_intent_lead,
      registration_goal: s.target?.registration_goal ?? null, visitors_goal: s.target?.visitors_goal ?? null, budget: s.target?.budget ?? null,
    };
    prev = cur;
    return row;
  });
}

// ---------- 2027 plan model (same maths as the deck) ----------
export type PlanScenario = {
  allocation: Record<string, number>; sponsor: Record<string, number>; elasticity: Record<string, number>; ops?: Record<string, number>;
  levers: { reg_floor: number; showup_floor: number; squad_rate: number; walkin_rate_stretch: number };
  assumptions: Assumptions; capacity: { venue_concurrent: number; peak_share: number; day1_share: number };
};

export function planModel(snapFinal: Snapshot, sc: PlanScenario) {
  const base0 = snapFinal.campaigns.map((c) => ({
    campaign_id: c.campaign_id, campaign_name: c.campaign_name, s0: c.spend, id0: c.identified,
    id_reg: div(c.registrations, c.identified) ?? 0, reg_conf: div(c.status.confirmed, c.registrations) ?? 0, conf_vis: div(c.visitors, c.status.confirmed) ?? 0,
    vis0: c.visitors,
  }));
  const regVis0 = base0.reduce((a, b) => a + b.vis0, 0);
  const walk0 = div(snapFinal.totals.walk_in_visitors, regVis0) ?? 0;
  const run = (stretch: boolean) => base0.map((b) => {
    const spend = sc.allocation[b.campaign_id] ?? 0;
    const extra = stretch ? sc.sponsor[b.campaign_id] ?? 0 : 0;
    const e = sc.elasticity[b.campaign_id] ?? 0.7;
    const identified = b.s0 > 0 ? b.id0 * Math.pow((spend + extra) / b.s0, e) : 0;
    const ir = stretch ? Math.max(b.id_reg, sc.levers.reg_floor) : b.id_reg;
    const sv = stretch ? Math.max(b.conf_vis, sc.levers.showup_floor) : b.conf_vis;
    const regs = identified * ir, conf = regs * b.reg_conf, vis = conf * sv;
    return { campaign_id: b.campaign_id, campaign_name: b.campaign_name, spend, sponsor: extra, identified, registrations: regs, confirmed: conf, visitors: vis,
      cost_per_visitor: div(spend + extra, vis) };
  });
  const sum = (rows: ReturnType<typeof run>, k: "identified" | "registrations" | "confirmed" | "visitors" | "spend" | "sponsor") => rows.reduce((a, r) => a + r[k], 0);
  const summarize = (rows: ReturnType<typeof run>, stretch: boolean) => {
    let registeredVisitors = sum(rows, "visitors");
    let squad = 0;
    if (stretch) {
      const refId = base0.find((b) => b.campaign_name.toLowerCase().includes("referral"))?.campaign_id;
      const refShow = base0.find((b) => b.campaign_id === refId)?.conf_vis ?? 0.85;
      const nonRefConf = rows.filter((r) => r.campaign_id !== refId).reduce((a, r) => a + r.confirmed, 0);
      squad = nonRefConf * sc.levers.squad_rate * refShow;
      registeredVisitors += squad;
    }
    const wr = stretch ? sc.levers.walkin_rate_stretch : walk0;
    const walkins = registeredVisitors * wr;
    const unique = registeredVisitors + walkins;
    const spend = sum(rows, "spend"), sponsor = sum(rows, "sponsor");
    const ops = stretch ? Object.values(sc.ops || {}).reduce((a, b) => a + (Number(b) || 0), 0) : 0; // B4 + B5 operating costs (Stretch only)
    return { identified: Math.round(sum(rows, "identified")), registrations: Math.round(sum(rows, "registrations")), confirmed: Math.round(sum(rows, "confirmed")),
      registered_visitors: Math.round(registeredVisitors), squad_loop_visitors: Math.round(squad), walk_ins: Math.round(walkins), unique_visitors: Math.round(unique),
      marketing_spend: spend, sponsor_money: sponsor, ops_cost: ops, all_in_cost: spend + sponsor + ops,
      cost_per_visitor: Math.round(spend / unique), cost_per_visitor_all_in: Math.round((spend + sponsor + ops) / unique),
      footfall: Math.round(unique * (snapFinal.totals.verified_admissions / Math.max(1, snapFinal.totals.visitors))),
      peak_inside: Math.round(unique * sc.capacity.day1_share * sc.capacity.peak_share) };
  };
  const baseRows = run(false), stretchRows = run(true);
  const base = summarize(baseRows, false), stretch = summarize(stretchRows, true);
  const ceiling = Math.round(sc.capacity.venue_concurrent / sc.capacity.peak_share / sc.capacity.day1_share);
  return {
    baseline_2025: { unique_visitors: snapFinal.totals.visitors, marketing_spend: snapFinal.totals.spend, walk_in_rate: walk0,
      cost_per_visitor: Math.round(snapFinal.totals.spend / Math.max(1, snapFinal.totals.visitors)) },
    base, stretch, capacity_ceiling: ceiling, over_capacity: stretch.unique_visitors > ceiling,
    channels: baseRows.map((b, i) => ({ ...b, stretch_identified: stretchRows[i].identified, stretch_visitors: stretchRows[i].visitors })),
  };
}
