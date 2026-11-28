"use client";
import { useState } from "react";
import { useAsOf } from "@/components/shell";
import { useApi, inr, n0, pct } from "@/lib/client";
import { Card, Pill, AskButton, Loading, ErrorBox } from "@/components/ui";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine, Cell, LabelList, ComposedChart, Line, Legend } from "recharts";

const colorFor = (s?: string) => (s === "red" ? "#C8413E" : s === "amber" ? "#C98204" : s === "green" ? "#0F8B8D" : "#9AA5B1");

export default function Channels() {
  const { asOf } = useAsOf();
  const ch = useApi<any[]>(`/api/channels?asOf=${asOf}`);
  const sig = useApi<any[]>(`/api/signals?asOf=${asOf}`);
  const own = useApi<any[]>(`/api/owners?asOf=${asOf}`);
  const [sel, setSel] = useState("C02");
  const ts = useApi<any[]>(`/api/timeseries?end=${asOf}&interval=week&campaign=${sel}`);
  if (ch.error) return <ErrorBox e={ch.error} />;
  if (!ch.data || !sig.data) return <Loading what="channels" />;
  const sMap = new Map(sig.data.map((s) => [`${s.threshold_id}|${s.scope_id}`, s]));
  const st = (id: string, c: string) => sMap.get(`${id}|${c}`)?.status as string | undefined;
  const SHORT: Record<string, string> = { C01: "Ambassadors", C02: "Paid Social", C03: "Creators", C04: "Partnerships", C05: "Referrals", C06: "Organic", C07: "Community" };
  const hil = ch.data.map((c) => ({ name: SHORT[c.campaign_id] || c.campaign_name, id: c.campaign_id, v: c.cost_per_high_intent_lead ? Math.round(c.cost_per_high_intent_lead) : 0, s: st("ch_cost_per_hil", c.campaign_id) }));
  const th = sig.data.find((s) => s.threshold_id === "ch_cost_per_hil");
  const selC = ch.data.find((c) => c.campaign_id === sel);
  const tsd = (ts.data || []).map((r) => ({ ...r, cphl: r.cost_per_high_intent_lead ? Math.round(r.cost_per_high_intent_lead) : null }));
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-navy">Channels & diagnosis</h1>
        <p className="text-sm text-slate">Which campaigns work, which don't, and why — at the end of <b className="num">{asOf}</b>. Quality signals (high-intent leads, intent rate) are readable weeks before cost-per-visitor exists.</p>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="₹ per high-intent lead — the early signal" right={<AskButton q="Rank the channels by cost per high-intent lead at this date and explain what it implies for budget.">Explain</AskButton>}>
          <div className="h-[270px]">
            <ResponsiveContainer>
              <BarChart data={hil} margin={{ top: 18, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#EEF1F5" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#52606D" }} interval={0} />
                <YAxis tick={{ fontSize: 11, fill: "#52606D" }} tickFormatter={(v) => `₹${v}`} />
                <Tooltip formatter={(v: any) => inr(v)} />
                <ReferenceLine y={200} stroke="#C8413E" strokeDasharray="4 3" label={{ value: "stop > ₹200", fontSize: 10, fill: "#C8413E", position: "insideTopLeft" }} />
                <ReferenceLine y={110} stroke="#0F8B8D" strokeDasharray="4 3" label={{ value: "scale ≤ ₹110", fontSize: 10, fill: "#0F8B8D", position: "insideTopLeft" }} />
                <Bar dataKey="v" radius={[4, 4, 0, 0]} isAnimationActive={false} onClick={(d: any) => setSel(d.id)}>{hil.map((d) => <Cell key={d.id} fill={colorFor(d.s)} cursor="pointer" />)}<LabelList dataKey="v" position="top" formatter={(v: any) => (v ? `₹${v}` : "")} style={{ fontSize: 11, fill: "#0B2545" }} /></Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="text-xs text-slate">Grey = fewer than {th ? "the minimum sample of" : ""} 50 leads (no call on noise). Click a bar to drill in. 2025 back-test: paid social crossed ₹200 by 15 Feb, while cost per registration still looked normal on 15 Mar.</p>
        </Card>
        <Card title={`Drill-down: ${selC?.campaign_name ?? sel}`} right={<select className="inp w-auto" value={sel} onChange={(e) => setSel(e.target.value)}>{ch.data.map((c) => <option key={c.campaign_id} value={c.campaign_id}>{c.campaign_name}</option>)}</select>}>
          <div className="h-[230px]">
            <ResponsiveContainer>
              <ComposedChart data={tsd} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#EEF1F5" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: "#52606D" }} tickFormatter={(d) => d.slice(5)} />
                <YAxis yAxisId="l" tick={{ fontSize: 11, fill: "#52606D" }} />
                <YAxis yAxisId="r" orientation="right" tick={{ fontSize: 11, fill: "#9AA5B1" }} tickFormatter={(v) => `₹${v}`} />
                <Tooltip formatter={(v: any, n: any) => (String(n).startsWith("₹") || String(n).includes("spend") ? inr(v) : n0(v))} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar yAxisId="l" dataKey="period_registrations" name="Registrations / week" fill="#0B2545" isAnimationActive={false} />
                <Line yAxisId="r" type="monotone" dataKey="cphl" name="₹ per high-intent lead (cum.)" stroke="#C98204" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          {selC && (
            <div className="mt-2 grid grid-cols-4 gap-2 text-xs">
              {[["Spend", inr(selC.spend)], ["Identified", n0(selC.identified)], ["Registered", n0(selC.registrations)], ["Confirmed now", n0(selC.status.confirmed)],
                ["Form completion", pct(selC.form_completion, 0)], ["Cancel rate", pct(selC.cancel_rate)], ["Intent rate", pct(selC.intent_rate_confirmed, 0)], ["Show-up", selC.show_up_rate === null ? "after event" : pct(selC.show_up_rate, 0)]]
                .map(([k, v]) => <div key={k} className="rounded-md bg-tint px-2 py-1.5"><div className="text-[10px] uppercase tracking-wide text-slate">{k}</div><div className="font-semibold text-navy num">{v}</div></div>)}
            </div>
          )}
          <div className="mt-2"><AskButton q={`Diagnose ${selC?.campaign_name} at this date: which funnel stage is weakest, how does it compare with the best channel, and what should we change?`}>Diagnose this channel</AskButton></div>
        </Card>
      </div>

      <Card title="Full channel economics" right={<span className="text-[11px] text-slate">people-level metrics are unique external people · platform counts are anonymous events</span>}>
        <div className="overflow-x-auto">
          <table className="t">
            <thead><tr>
              <th>Campaign</th><th className="text-right">Spend</th><th className="text-right">Clicks*</th><th className="text-right">Identified</th><th className="text-right">High-intent</th><th className="text-right">Registered</th>
              <th className="text-right">Confirmed</th><th className="text-right">Cancelled</th><th>Form compl.</th><th>Cancel rate</th><th>Intent rate</th><th className="text-right">₹/reg</th><th className="text-right">₹/confirmed</th><th className="text-right">Visitors</th><th>Show-up</th><th>₹/visitor</th>
            </tr></thead>
            <tbody>
              {ch.data.map((c) => (
                <tr key={c.campaign_id} className={sel === c.campaign_id ? "bg-teal/5" : ""} onClick={() => setSel(c.campaign_id)}>
                  <td className="cursor-pointer"><div className="font-medium text-navy">{c.campaign_name}</div><div className="text-[11px] text-slate">{c.campaign_id} · {c.owner_name}</div></td>
                  <td className="text-right num">{inr(c.spend)}</td><td className="text-right num text-slate">{n0(c.clicks)}</td>
                  <td className="text-right num">{n0(c.identified)}</td><td className="text-right num">{n0(c.high_intent_leads)}</td><td className="text-right num">{n0(c.registrations)}</td>
                  <td className="text-right num">{n0(c.status.confirmed)}</td><td className="text-right num">{n0(c.status.cancelled)}</td>
                  <td><Pill s={st("ch_form_completion", c.campaign_id) || "insufficient_data"}>{pct(c.form_completion, 0)}</Pill></td>
                  <td><Pill s={st("ch_cancel_rate", c.campaign_id) || "insufficient_data"}>{pct(c.cancel_rate)}</Pill></td>
                  <td><Pill s={st("ch_intent_rate", c.campaign_id) || "insufficient_data"}>{pct(c.intent_rate_confirmed, 0)}</Pill></td>
                  <td className="text-right num">{inr(c.cost_per_registration)}</td><td className="text-right num">{inr(c.cost_per_confirmed)}</td>
                  <td className="text-right num">{n0(c.visitors)}</td>
                  <td className="num">{c.show_up_rate === null ? <span className="text-xs text-mute">—</span> : pct(c.show_up_rate, 0)}</td>
                  <td>{c.cost_per_visitor === null ? <span className="text-xs text-mute">after event</span> : <Pill s={st("ch_cost_per_visitor", c.campaign_id) || "insufficient_data"}>{inr(c.cost_per_visitor)}</Pill>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] text-slate">*Clicks, impressions, reach and landing sessions are anonymous platform events — they are not people and are never added into people counts. Form completion counts people who started the form ≥14 days before the date.</p>
      </Card>

      <Card title="Owner performance" right={<AskButton q="Compare owner performance at this date. Who needs support and on what?">Compare owners</AskButton>}>
        {!own.data ? <Loading /> : (
          <table className="t">
            <thead><tr><th>Owner</th><th>Campaigns</th><th className="text-right">Spend</th><th className="text-right">High-intent</th><th className="text-right">Registered</th><th className="text-right">Confirmed</th><th className="text-right">Cancelled</th><th className="text-right">Visitors</th><th className="text-right">₹/reg</th><th className="text-right">₹/visitor</th></tr></thead>
            <tbody>{own.data.map((o) => (
              <tr key={o.owner_id}><td className="font-medium text-navy">{o.owner_name}</td><td className="text-xs text-slate">{o.campaigns.join(", ")}</td><td className="text-right num">{inr(o.spend)}</td><td className="text-right num">{n0(o.high_intent_leads)}</td>
                <td className="text-right num">{n0(o.registrations)}</td><td className="text-right num">{n0(o.confirmed)}</td><td className="text-right num">{n0(o.cancelled)}</td><td className="text-right num">{n0(o.visitors)}</td><td className="text-right num">{inr(o.cost_per_registration)}</td><td className="text-right num">{o.cost_per_visitor === null ? "—" : inr(o.cost_per_visitor)}</td></tr>
            ))}</tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
