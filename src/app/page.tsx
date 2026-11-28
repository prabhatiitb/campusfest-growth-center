"use client";
import { useAsOf } from "@/components/shell";
import { useApi, inr, n0, pct, fmt } from "@/lib/client";
import { Card, Kpi, Pill, AskButton, Loading, ErrorBox, toneFor } from "@/components/ui";
import { ResponsiveContainer, ComposedChart, Line, Area, XAxis, YAxis, Tooltip, CartesianGrid, Legend, BarChart, Bar, Cell, LabelList } from "recharts";

export default function Overview() {
  const { asOf } = useAsOf();
  const ov = useApi<any>(`/api/overview?asOf=${asOf}`);
  const ts = useApi<any[]>(`/api/timeseries?end=${asOf}&interval=week`);
  const sig = useApi<any[]>(`/api/signals?asOf=${asOf}`);
  const ch = useApi<any[]>(`/api/channels?asOf=${asOf}`);
  if (ov.error) return <ErrorBox e={ov.error} />;
  const o = ov.data;
  if (!o) return <Loading what="overview" />;
  const f = o.funnel, tg = o.target, pre = o.phase === "pre_event";
  const funnel = [
    { k: "Identified", v: f.identified_external, c: "#0B2545" },
    { k: "High-intent", v: f.high_intent_leads, c: "#1f4470" },
    { k: "Registered", v: f.registrations, c: "#2f5d8c" },
    { k: "Confirmed now", v: f.status_now.confirmed, c: "#0F8B8D" },
    { k: "Visited", v: f.visitors, c: "#0c7476" },
  ];
  const alerts = (sig.data || []).filter((s) => s.status === "red" || s.status === "amber").sort((a, b) => (a.status === "red" ? -1 : 1) - (b.status === "red" ? -1 : 1));
  const sMap = new Map((sig.data || []).map((s) => [`${s.threshold_id}|${s.scope_id}`, s]));
  const proj = o.projection;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-navy">Funnel & targets — {o.event.name}</h1>
          <p className="text-sm text-slate">
            Snapshot at end of <b className="num">{o.as_of}</b> (IST) · {pre ? <><b>{Math.ceil(o.days_until_event)} days</b> to the festival</> : o.phase === "during_event" ? "festival in progress" : "post-event actuals"}
            {tg && <> · targets: <b>{tg.version}</b> (effective {tg.effective_at.slice(0, 10)})</>}
          </p>
        </div>
        <div className="flex gap-2"><Pill s="red">{o.signal_counts.red} stop</Pill><Pill s="amber">{o.signal_counts.amber} change</Pill><Pill s="green">{o.signal_counts.green} scale</Pill></div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Identified external people" value={n0(f.identified_external)} sub={tg ? `goal ${n0(tg.identified_goal)} · ${pct(o.vs_target.identified, 0)}` : null} progress={o.vs_target?.identified} tone={toneFor(o.vs_target?.identified) as any} />
        <Kpi label="Registrations" value={n0(f.registrations)} sub={tg ? `goal ${n0(tg.registration_goal)} · ${pct(o.vs_target.registrations, 0)}` : null} progress={o.vs_target?.registrations} tone={toneFor(o.vs_target?.registrations) as any} />
        <Kpi label="Confirmed now" value={n0(f.status_now.confirmed)} sub={`${pct(o.rates.confirm_rate)} of registrations · ${n0(f.status_now.cancelled)} cancelled`} />
        {pre
          ? <Kpi label="Projected visitors" value={n0(proj.projected_visitors)} sub={tg ? `goal ${n0(tg.visitors_goal)} · secured ${n0(proj.secured)} + forecast` : null} progress={tg ? proj.projected_visitors / tg.visitors_goal : null} tone={toneFor(tg ? proj.projected_visitors / tg.visitors_goal : null) as any} />
          : <Kpi label="Unique verified visitors" value={n0(f.visitors)} sub={tg ? `goal ${n0(tg.visitors_goal)} · ${pct(o.vs_target.visitors, 0)} · ${n0(f.walk_in_visitors)} walk-ins` : null} progress={o.vs_target?.visitors} tone={toneFor(o.vs_target?.visitors) as any} />}
        <Kpi label="Marketing spend" value={inr(f.spend)} sub={tg ? `budget ${inr(tg.budget)} · ${pct(o.vs_target.budget_used, 0)} used` : null} progress={o.vs_target?.budget_used} tone={(o.vs_target?.budget_used ?? 0) > 1 ? "coral" : "navy"} />
        <Kpi label={pre ? "₹ per high-intent lead" : "₹ per verified visitor"} value={inr(pre ? o.unit_costs.per_high_intent_lead : o.unit_costs.per_visitor)} sub={`₹${n0(o.unit_costs.per_registration)} per registration`} />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Funnel (unique people)" className="xl:col-span-1" right={<AskButton q="Where is the biggest drop in the funnel at this date, and which channels drive it?">Diagnose</AskButton>}>
          <div className="h-[250px]">
            <ResponsiveContainer>
              <BarChart data={funnel} layout="vertical" margin={{ left: 10, right: 60 }}>
                <XAxis type="number" hide /><YAxis type="category" dataKey="k" width={92} tick={{ fontSize: 12, fill: "#52606D" }} axisLine={false} tickLine={false} />
                <Tooltip formatter={(v: any) => n0(v)} />
                <Bar dataKey="v" radius={[0, 4, 4, 0]} isAnimationActive={false}>{funnel.map((d) => <Cell key={d.k} fill={d.c} />)}<LabelList dataKey="v" position="right" formatter={(v: any) => n0(v)} style={{ fontSize: 12, fill: "#0B2545", fontWeight: 600 }} /></Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-slate">
            <span>Identified → registered</span><b className="text-right text-navy num">{pct(o.rates.identified_to_registered)}</b>
            <span>Intent rate of confirmed</span><b className="text-right text-navy num">{pct(o.rates.intent_rate_confirmed)}</b>
            <span title="Confirmed registrants who visited ÷ confirmed registrants. Walk-ins are not in this rate.">Show-up (confirmed who visited ÷ confirmed)</span><b className="text-right text-navy num">{o.rates.show_up_rate === null ? "after gates open" : `${pct(o.rates.show_up_rate)} · ${n0(f.confirmed_visited)} ÷ ${n0(f.status_now.confirmed)}`}</b>
            {!pre && <><span>Walk-in visitors (no registration)</span><b className="text-right text-navy num">{n0(f.walk_in_visitors)} · not in show-up</b></>}
            <span>Verified admissions (entries)</span><b className="text-right text-navy num">{n0(f.verified_admissions)}</b>
          </div>
        </Card>

        <Card title="Weekly trajectory vs active goals" className="xl:col-span-2">
          <div className="h-[300px]">
            {ts.data ? (
              <ResponsiveContainer>
                <ComposedChart data={ts.data} margin={{ top: 5, right: 20, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#EEF1F5" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: "#52606D" }} tickFormatter={(d) => d.slice(5)} />
                  <YAxis yAxisId="p" tick={{ fontSize: 11, fill: "#52606D" }} />
                  <YAxis yAxisId="s" orientation="right" tick={{ fontSize: 11, fill: "#9AA5B1" }} tickFormatter={(v) => `₹${Math.round(v / 1000)}k`} />
                  <Tooltip formatter={(v: any, n: any) => (String(n).includes("spend") ? inr(v) : n0(v))} labelFormatter={(l) => `Week ending ${l}`} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Area yAxisId="s" type="monotone" dataKey="cumulative_spend" name="Cumulative spend" fill="#D9DEE5" stroke="#9AA5B1" fillOpacity={0.4} isAnimationActive={false} />
                  <Line yAxisId="p" type="monotone" dataKey="cumulative_registrations" name="Registrations" stroke="#0B2545" strokeWidth={2} dot={false} isAnimationActive={false} />
                  <Line yAxisId="p" type="monotone" dataKey="confirmed_now" name="Confirmed now" stroke="#0F8B8D" strokeWidth={2} dot={false} isAnimationActive={false} />
                  <Line yAxisId="p" type="monotone" dataKey="cumulative_visitors" name="Verified visitors" stroke="#C98204" strokeWidth={2} dot={false} isAnimationActive={false} />
                  <Line yAxisId="p" type="stepAfter" dataKey="registration_goal" name="Registration goal" stroke="#0B2545" strokeDasharray="4 4" dot={false} isAnimationActive={false} />
                  <Line yAxisId="p" type="stepAfter" dataKey="visitors_goal" name="Visitor goal" stroke="#C98204" strokeDasharray="4 4" dot={false} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            ) : <Loading what="trend" />}
          </div>
          {pre && <p className="mt-1 text-xs text-slate">Projection: {proj.method}. Secured {n0(proj.secured)} · run-rate {n0(proj.weekly_run_rate)} registrations/week · forecast {n0(proj.forecast_new_registrations)} more. Conservative: 2025 registrations accelerated near the event.</p>}
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-5">
        <Card title={`Signals needing action (${alerts.length})`} className="xl:col-span-2" right={<AskButton q="Summarise the red and amber signals at this date and recommend the top 2 actions with owners.">Monday brief</AskButton>}>
          {!sig.data ? <Loading what="signals" /> : alerts.length === 0 ? <p className="text-sm text-slate">No red or amber signals at this date.</p> : (
            <ul className="max-h-[360px] space-y-2 overflow-y-auto pr-1">
              {alerts.map((s, i) => (
                <li key={i} className="rounded-lg border border-line p-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div><div className="text-[13px] font-medium text-navy">{s.scope_name}</div><div className="text-xs text-slate">{s.label}: <b className="num text-ink">{fmt(s.value, s.unit)}</b> <span className="text-mute">(n={n0(s.sample)})</span></div></div>
                    <Pill s={s.status} />
                  </div>
                  {s.action && <div className="mt-1 text-xs text-ink">→ {s.action}</div>}
                  <div className="mt-1.5"><AskButton q={`Why is "${s.label}" ${s.status} for ${s.scope_name} at this date? Give the evidence and what to do; offer to create a task.`}>Why & what to do</AskButton></div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Channel scorecard" className="xl:col-span-3" right={<span className="text-[11px] text-slate">pills = decision rules (editable in Execution → Thresholds)</span>}>
          {!ch.data ? <Loading what="channels" /> : (
            <div className="overflow-x-auto">
              <table className="t">
                <thead><tr><th>Campaign</th><th className="text-right">Spend</th><th className="text-right">High-intent</th><th>₹ / lead</th><th className="text-right">Registered</th><th>Intent rate</th><th className="text-right">Visitors</th><th className="text-right">₹ / visitor</th></tr></thead>
                <tbody>
                  {ch.data.map((c) => {
                    const a = sMap.get(`ch_cost_per_hil|${c.campaign_id}`), b = sMap.get(`ch_intent_rate|${c.campaign_id}`), v = sMap.get(`ch_cost_per_visitor|${c.campaign_id}`);
                    return (
                      <tr key={c.campaign_id}>
                        <td><div className="font-medium text-navy">{c.campaign_name}</div><div className="text-[11px] text-slate">{c.owner_name}{c.campaign_status !== "active" && <> · <b className="text-amber">{c.campaign_status}</b></>}</div></td>
                        <td className="text-right num">{inr(c.spend)}</td>
                        <td className="text-right num">{n0(c.high_intent_leads)}</td>
                        <td><Pill s={a?.status || "insufficient_data"}>{inr(c.cost_per_high_intent_lead)}</Pill></td>
                        <td className="text-right num">{n0(c.registrations)}</td>
                        <td><Pill s={b?.status || "insufficient_data"}>{pct(c.intent_rate_confirmed, 0)}</Pill></td>
                        <td className="text-right num">{n0(c.visitors)}</td>
                        <td className="text-right">{c.cost_per_visitor === null ? <span className="text-xs text-mute">after event</span> : <Pill s={v?.status || "insufficient_data"}>{inr(c.cost_per_visitor)}</Pill>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

