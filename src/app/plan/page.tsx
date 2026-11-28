"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, useApi, inr, n0, pct, EVT } from "@/lib/client";
import { Card, Kpi, AskButton, Loading, ErrorBox } from "@/components/ui";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Cell, LabelList, ReferenceLine } from "recharts";

const NAMES: Record<string, string> = { C01: "Ambassadors · B1", C02: "Paid Social", C03: "Creators", C04: "Partnerships · B1", C05: "Referrals · B2", C06: "Organic", C07: "Community · B1" };
const LEVERS: [string, string, number, number, number][] = [
  ["reg_floor", "Registration floor (B4: identified → registered)", 0.6, 0.95, 0.01],
  ["showup_floor", "Show-up floor (B4: confirmed → visited)", 0.6, 0.95, 0.01],
  ["squad_rate", "Squad loop: friends per confirmed (B2)", 0, 0.2, 0.01],
  ["walkin_rate_stretch", "Walk-in rate (B5)", 0, 0.2, 0.005],
];

export default function Planner() {
  const init = useApi<any>("/api/plan");
  const [sc, setSc] = useState<any>(null);
  const [res, setRes] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false); const [saved, setSaved] = useState<string | null>(null);
  const timer = useRef<any>(null);
  useEffect(() => { if (init.data && !sc) { setSc(init.data.scenario); setRes(init.data); } }, [init.data, sc]);
  useEffect(() => {
    if (!sc) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => { try { setRes(await api("POST", "/api/plan", sc)); setErr(null); } catch (e: any) { setErr(e.message); } }, 250);
  }, [sc]);
  // data edits elsewhere (campaigns, marketing log) change the 2025 calibration → recompute without a reload
  const scRef = useRef<any>(null); scRef.current = sc;
  useEffect(() => {
    const h = async () => { if (scRef.current) { try { setRes(await api("POST", "/api/plan", scRef.current)); } catch {} } };
    window.addEventListener(EVT, h); window.addEventListener("focus", h);
    return () => { window.removeEventListener(EVT, h); window.removeEventListener("focus", h); };
  }, []);
  const total = useMemo(() => (sc ? Object.values(sc.allocation as Record<string, number>).reduce((a, b) => a + Number(b || 0), 0) : 0), [sc]);
  const sponsorTotal = useMemo(() => (sc ? Object.values(sc.sponsor as Record<string, number>).reduce((a, b) => a + Number(b || 0), 0) : 0), [sc]);
  if (init.error) return <ErrorBox e={init.error} />;
  if (!sc || !res) return <Loading what="plan" />;
  const setA = (k: string, v: number) => setSc({ ...sc, allocation: { ...sc.allocation, [k]: Math.max(0, Math.round(v)) } });
  const setS = (k: string, v: number) => setSc({ ...sc, sponsor: { ...sc.sponsor, [k]: Math.max(0, Math.round(v)) } });
  const setO = (k: string, v: number) => setSc({ ...sc, ops: { ...(sc.ops || {}), [k]: Math.max(0, Math.round(v)) } });
  const opsTotal = Object.values((sc.ops || {}) as Record<string, number>).reduce((a, x) => a + Number(x || 0), 0);
  const setL = (k: string, v: number) => setSc({ ...sc, levers: { ...sc.levers, [k]: v } });
  const b = res.base, s = res.stretch, b0 = res.baseline_2025;
  const bridge = [
    { k: "2025 actual", v: b0.unique_visitors, c: "#52606D" },
    { k: "2027 Base", v: b.unique_visitors, c: "#0B2545" },
    { k: "2027 Stretch", v: s.unique_visitors, c: "#0F8B8D" },
    { k: "Venue ceiling", v: res.capacity_ceiling, c: "#D9DEE5" },
  ];
  const save = async () => { setSaving(true); try { await api("PUT", "/api/plan", sc); setSaved(new Date().toLocaleTimeString()); } catch (e: any) { setErr(e.message); } finally { setSaving(false); } };
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-navy">2027 Mumbai planner — Base vs Stretch</h1>
          <p className="text-sm text-slate">Same model as the strategy deck: each channel's 2025 economics (computed live from the data) scaled with diminishing returns. Edit the budget or levers — results recompute instantly; Save persists the scenario.</p>
        </div>
        <div className="flex items-center gap-2">{saved && <span className="text-xs text-teal">Saved {saved}</span>}<button className="btn-ghost" onClick={() => init.data && setSc(init.data.scenario)}>Revert</button><button className="btn-primary" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save scenario"}</button></div>
      </div>
      {err && <ErrorBox e={err} />}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Kpi label="2025 actual visitors" value={n0(b0.unique_visitors)} sub={`₹${n0(b0.cost_per_visitor)} per visitor`} />
        <Kpi label="Base (same ₹3L, reallocated: cut paid/creators + B1 + B2 shift)" value={n0(b.unique_visitors)} sub={`${pct(b.unique_visitors / b0.unique_visitors - 1, 0)} vs 2025 · ₹${n0(b.cost_per_visitor)}/visitor`} tone="navy" />
        <Kpi label="Stretch (bets B2–B5 land)" value={n0(s.unique_visitors)} sub={`${pct(s.unique_visitors / b0.unique_visitors - 1, 0)} vs 2025 · ₹${n0(s.cost_per_visitor_all_in)} all-in = (${inr(s.marketing_spend)} + ${inr(s.sponsor_money)} + ${inr(s.ops_cost)} ops) ÷ ${n0(s.unique_visitors)}`} tone="teal" />
        <Kpi label="Budget lines" value={inr(total)} sub={`marketing · + ${inr(sponsorTotal)} sponsor + ${inr(opsTotal)} ops (B4 + B5), Stretch only`} />
        <Kpi label="Peak inside (Stretch)" value={n0(s.peak_inside)} sub={`ceiling ${n0(res.capacity_ceiling)} visitors · ${res.over_capacity ? "OVER capacity" : "within capacity"}`} tone={res.over_capacity ? "coral" : "teal"} progress={s.unique_visitors / res.capacity_ceiling} />
      </div>
      <div className="grid gap-4 xl:grid-cols-5">
        <Card title="Budget allocation (₹) — Base uses marketing only; Stretch adds sponsor money" className="xl:col-span-3" right={<AskButton q="Look at the current 2027 plan allocation. Which reallocation would add the most visitors within the ₹150-per-extra-visitor gate? Simulate it.">Optimise with Copilot</AskButton>}>
          <div className="overflow-x-auto"><table className="t">
            <thead><tr><th>Channel</th><th>Marketing ₹</th><th>Sponsor ₹</th><th className="text-right">Base</th><th className="text-right">Stretch</th><th className="text-right">₹/visitor</th></tr></thead>
            <tbody>
              {res.channels.map((c: any) => (
                <tr key={c.campaign_id}>
                  <td className="font-medium text-navy">{NAMES[c.campaign_id] || c.campaign_name}</td>
                  <td><div className="flex items-center gap-2"><input type="range" min={0} max={200000} step={1000} value={sc.allocation[c.campaign_id] || 0} onChange={(e) => setA(c.campaign_id, +e.target.value)} className="w-20 accent-[#0B2545]" /><input className="inp w-[86px] num" value={sc.allocation[c.campaign_id] || 0} onChange={(e) => setA(c.campaign_id, +e.target.value || 0)} /></div></td>
                  <td><input className="inp w-[80px] num" value={sc.sponsor[c.campaign_id] || 0} onChange={(e) => setS(c.campaign_id, +e.target.value || 0)} /></td>
                  <td className="text-right num">{n0(c.visitors)}</td><td className="text-right num text-teal">{n0(c.stretch_visitors)}</td><td className="text-right num">{inr(c.cost_per_visitor)}</td>
                </tr>
              ))}
              <tr className="bg-tint/60">
                <td className="font-medium text-navy">Ops · B4 show-up + B5 fest-day <span className="text-[11px] text-slate">(Stretch only)</span></td>
                <td><div className="flex items-center gap-1 text-[11px] text-slate">B4 <input className="inp w-[70px] num" value={sc.ops?.B4 ?? 0} onChange={(e) => setO("B4", +e.target.value || 0)} /> B5 <input className="inp w-[70px] num" value={sc.ops?.B5 ?? 0} onChange={(e) => setO("B5", +e.target.value || 0)} /></div></td>
                <td className="num text-slate">{inr(opsTotal)}</td><td className="text-right text-slate">—</td><td className="text-right text-slate">—</td><td />
              </tr>
              <tr><td className="font-semibold">Total</td><td className={`num font-semibold ${total > 300000 ? "text-coral" : "text-navy"}`}>{inr(total)} {total > 300000 && <span className="text-[11px]">over ₹3L budget</span>}</td><td className="num font-semibold">{inr(sponsorTotal)}</td><td className="text-right num font-semibold">{n0(b.registered_visitors)}</td><td className="text-right num font-semibold text-teal">{n0(s.registered_visitors)}</td><td /></tr>
            </tbody>
          </table></div>
          <p className="mt-2 text-[11px] text-slate">Per-channel visitors exclude walk-ins and the squad loop (added to totals). Elasticities: peer channels {sc.elasticity.C01}, paid {sc.elasticity.C02}, organic {sc.elasticity.C06} — assumptions [A].</p>
        </Card>
        <div className="space-y-4 xl:col-span-2">
          <Card title="Stretch levers (B2–B5)">
            <div className="space-y-3">
              {LEVERS.map(([k, l, mn, mx, st]) => (
                <div key={k}>
                  <div className="flex justify-between text-xs"><span className="text-slate">{l}</span><b className="num text-navy">{pct(sc.levers[k], 1)}</b></div>
                  <input type="range" min={mn} max={mx} step={st} value={sc.levers[k]} onChange={(e) => setL(k, +e.target.value)} className="w-full accent-[#0F8B8D]" />
                </div>
              ))}
            </div>
          </Card>
          <Card title="2025 → Base → Stretch vs venue ceiling">
            <div className="h-[200px]">
              <ResponsiveContainer>
                <BarChart data={bridge} margin={{ top: 18, right: 10, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#EEF1F5" vertical={false} />
                  <XAxis dataKey="k" tick={{ fontSize: 11, fill: "#52606D" }} /><YAxis tick={{ fontSize: 11, fill: "#52606D" }} />
                  <Tooltip formatter={(v: any) => n0(v)} />
                  <ReferenceLine y={2200} stroke="#C98204" strokeDasharray="4 3" label={{ value: "2025 goal 2,200", fontSize: 10, fill: "#C98204", position: "insideTopLeft" }} />
                  <Bar dataKey="v" radius={[4, 4, 0, 0]} isAnimationActive={false}>{bridge.map((d) => <Cell key={d.k} fill={d.c} />)}<LabelList dataKey="v" position="top" formatter={(v: any) => n0(v)} style={{ fontSize: 11, fill: "#0B2545", fontWeight: 600 }} /></Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </div>
      </div>
      <Card title="Funnel comparison">
        <table className="t">
          <thead><tr><th>Stage</th><th className="text-right">Base</th><th className="text-right">Stretch</th></tr></thead>
          <tbody>
            {[["Identified people", b.identified, s.identified], ["Registered", b.registrations, s.registrations], ["Confirmed", b.confirmed, s.confirmed], ["Visited (registered)", b.registered_visitors - b.squad_loop_visitors, s.registered_visitors - s.squad_loop_visitors],
              ["+ Squad-loop friends (B2)", b.squad_loop_visitors, s.squad_loop_visitors], ["+ Walk-ins (B5)", b.walk_ins, s.walk_ins], ["= Unique verified visitors", b.unique_visitors, s.unique_visitors], ["Footfall (entries)", b.footfall, s.footfall], ["Marketing ₹", inr(b.marketing_spend), inr(s.marketing_spend)], ["Sponsor co-funding ₹ (B3)", inr(b.sponsor_money), inr(s.sponsor_money)], ["Ops ₹ (B4 + B5)", inr(b.ops_cost), inr(s.ops_cost)], ["All-in ₹", inr(b.all_in_cost), inr(s.all_in_cost)],
              ["Cost per visitor (marketing only)", inr(b.cost_per_visitor), inr(s.cost_per_visitor)], ["Cost per visitor (all-in: marketing + sponsor + ops)", inr(b.cost_per_visitor_all_in), inr(s.cost_per_visitor_all_in)]]
              .map(([k, x, y]: any) => <tr key={k}><td className={String(k).startsWith("=") ? "font-semibold text-navy" : ""}>{k}</td><td className="text-right num">{typeof x === "number" ? n0(x) : x}</td><td className="text-right num text-teal">{typeof y === "number" ? n0(y) : y}</td></tr>)}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
