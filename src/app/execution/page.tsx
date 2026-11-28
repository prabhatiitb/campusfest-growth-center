"use client";
import { useState } from "react";
import { api, useApi, inr, n0, pct } from "@/lib/client";
import { Card, Pill, AskButton, Loading, ErrorBox } from "@/components/ui";

const TABS = ["Tasks", "Campaigns", "Marketing log", "Targets", "Thresholds", "Registrations"] as const;
const OWNERS = ["Meera Iyer", "Arjun Verma", "Nisha Rao", "Dev Malhotra", "Riya Kapoor", "Kabir Shah"];
const BETS = ["", "B1", "B2", "B3", "B4", "B5", "Spend gate", "Guardrail"];

export default function Execution() {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Tasks");
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-navy">Execution manager</h1>
          <p className="text-sm text-slate">Every change is saved to the database, logged, and immediately recomputes every chart, signal and Copilot answer.</p>
          <p className="mt-1 rounded-md border border-amber/50 bg-amber/5 px-2 py-1 text-xs text-amber">Shared demo: edits are visible to every reviewer. ‘Restore original 2025 data’ (Data &amp; rules) resets.</p>
        </div>
        <div className="flex flex-wrap gap-1 rounded-lg bg-white p-1 border border-line">
          {TABS.map((t) => <button key={t} onClick={() => setTab(t)} className={`rounded-md px-3 py-1.5 text-sm ${tab === t ? "bg-navy text-white" : "text-slate hover:bg-tint"}`}>{t}</button>)}
        </div>
      </div>
      {tab === "Tasks" && <Tasks />}
      {tab === "Campaigns" && <Campaigns />}
      {tab === "Marketing log" && <Activity />}
      {tab === "Targets" && <Targets />}
      {tab === "Thresholds" && <Thresholds />}
      {tab === "Registrations" && <Registrations />}
    </div>
  );
}

function useAction() {
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<any>) => { setBusy(true); setErr(null); try { await f(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  return { err, busy, run };
}

function Tasks() {
  const [filter, setFilter] = useState("");
  const t = useApi<any[]>(`/api/tasks${filter ? `?status=${filter}` : ""}`);
  const camps = useApi<any>("/api/campaigns");
  const { err, busy, run } = useAction();
  const blank = { title: "", description: "", owner_name: "", due_date: "", priority: "medium", campaign_id: "", bet: "", metric: "" };
  const [f, setF] = useState<any>(blank);
  const [edit, setEdit] = useState<number | null>(null); const [ef, setEf] = useState<any>({});
  const all = t.data || [];
  const counts = all.reduce((a: any, x: any) => ((a[x.status] = (a[x.status] || 0) + 1), a), {});
  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <Card title="New task" className="xl:col-span-1">
        <div className="space-y-2">
          <input className="inp" placeholder="Title (e.g. Cut Paid Social to retargeting)" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
          <textarea className="inp h-20" placeholder="Description / evidence" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
          <div className="grid grid-cols-2 gap-2">
            <select className="inp" value={f.owner_name} onChange={(e) => setF({ ...f, owner_name: e.target.value })}><option value="">Owner…</option>{OWNERS.map((o) => <option key={o}>{o}</option>)}</select>
            <input type="date" className="inp" value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} />
            <select className="inp" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>{["low", "medium", "high"].map((p) => <option key={p}>{p}</option>)}</select>
            <select className="inp" value={f.bet} onChange={(e) => setF({ ...f, bet: e.target.value })}>{BETS.map((b) => <option key={b} value={b}>{b || "Bet / guardrail…"}</option>)}</select>
            <select className="inp col-span-2" value={f.campaign_id} onChange={(e) => setF({ ...f, campaign_id: e.target.value })}><option value="">Campaign (optional)…</option>{(camps.data?.campaigns || []).map((c: any) => <option key={c.campaign_id} value={c.campaign_id}>{c.campaign_name}</option>)}</select>
            <input className="inp col-span-2" placeholder="Metric to watch (e.g. ₹ per high-intent lead)" value={f.metric} onChange={(e) => setF({ ...f, metric: e.target.value })} />
          </div>
          {err && <p className="text-xs text-coral">{err}</p>}
          <button className="btn-primary w-full justify-center" disabled={busy} onClick={() => run(async () => { await api("POST", "/api/tasks", f); setF(blank); })}>Create task</button>
          <p className="text-[11px] text-slate">Or ask the Copilot to draft one — it only saves after you click Confirm.</p>
        </div>
      </Card>
      <Card title={`Tasks (${all.length})`} className="xl:col-span-2" right={<div className="flex items-center gap-2"><select className="inp w-auto" value={filter} onChange={(e) => setFilter(e.target.value)}><option value="">All statuses</option>{["todo", "in_progress", "blocked", "done"].map((s) => <option key={s}>{s}</option>)}</select><AskButton q="Review the open tasks against the current signals. Which are missing, overdue or no longer needed?">Review with Copilot</AskButton></div>}>
        <div className="mb-3 flex gap-2 text-xs">{["todo", "in_progress", "blocked", "done"].map((s) => <span key={s} className="rounded bg-tint px-2 py-1 text-slate">{s.replace("_", " ")}: <b className="text-navy">{counts[s] || 0}</b></span>)}</div>
        {t.error ? <ErrorBox e={t.error} /> : !t.data ? <Loading /> : !all.length ? <p className="text-sm text-slate">No tasks yet. Create one, or ask the Copilot: “What should we do this week? Create a task for the top action.”</p> : (
          <div className="overflow-x-auto"><table className="t">
            <thead><tr><th>Task</th><th>Owner</th><th>Due</th><th>Status</th><th>Priority</th><th>Link</th><th /></tr></thead>
            <tbody>{all.map((x: any) => edit === x.id ? (
              <tr key={x.id} className="bg-tint/60">
                <td><input className="inp mb-1" value={ef.title} onChange={(e) => setEf({ ...ef, title: e.target.value })} /><textarea className="inp h-16 text-xs" value={ef.description || ""} onChange={(e) => setEf({ ...ef, description: e.target.value })} /></td>
                <td><select className="inp" value={ef.owner_name || ""} onChange={(e) => setEf({ ...ef, owner_name: e.target.value })}><option value="" />{OWNERS.map((o) => <option key={o}>{o}</option>)}</select></td>
                <td><input type="date" className="inp" value={ef.due_date || ""} onChange={(e) => setEf({ ...ef, due_date: e.target.value })} /></td>
                <td colSpan={3}><select className="inp" value={ef.priority} onChange={(e) => setEf({ ...ef, priority: e.target.value })}>{["low", "medium", "high"].map((p) => <option key={p}>{p}</option>)}</select></td>
                <td className="whitespace-nowrap"><button className="btn-teal !px-2 !py-1 text-xs" onClick={() => run(async () => { await api("PATCH", `/api/tasks/${x.id}`, { title: ef.title, description: ef.description, owner_name: ef.owner_name, due_date: ef.due_date, priority: ef.priority }); setEdit(null); })}>Save</button> <button className="btn-ghost !px-2 !py-1 text-xs" onClick={() => setEdit(null)}>Cancel</button></td>
              </tr>
            ) : (
              <tr key={x.id}>
                <td><div className="font-medium text-navy">#{x.id} {x.title}</div>{x.description && <div className="mt-0.5 max-w-[420px] text-xs text-slate line-clamp-3">{x.description}</div>}<div className="mt-1 text-[11px] text-mute">created by {x.created_by}</div></td>
                <td className="text-sm">{x.owner_name || "—"}</td>
                <td className="num text-sm">{x.due_date || "—"}</td>
                <td><select className="inp !py-1 text-xs" value={x.status} onChange={(e) => run(() => api("PATCH", `/api/tasks/${x.id}`, { status: e.target.value }))}>{["todo", "in_progress", "blocked", "done"].map((s) => <option key={s}>{s}</option>)}</select></td>
                <td><Pill s={x.priority === "high" ? "red" : x.priority === "medium" ? "amber" : "insufficient_data"}>{x.priority}</Pill></td>
                <td className="text-xs text-slate">{[x.bet, x.campaign_id, x.metric].filter(Boolean).join(" · ") || "—"}</td>
                <td className="whitespace-nowrap"><button className="text-xs text-navy underline" onClick={() => { setEdit(x.id); setEf(x); }}>Edit</button> <button className="text-xs text-coral underline" onClick={() => confirm("Delete this task?") && run(() => api("DELETE", `/api/tasks/${x.id}`))}>Delete</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
    </div>
  );
}

function Campaigns() {
  const c = useApi<any>("/api/campaigns");
  const { err, busy, run } = useAction();
  const [draft, setDraft] = useState<Record<string, any>>({});
  if (c.error) return <ErrorBox e={c.error} />;
  if (!c.data) return <Loading />;
  return (
    <Card title="Campaigns" right={<span className="text-[11px] text-slate">Pausing a campaign or changing its owner flows into the scorecards and the Copilot</span>}>
      {err && <ErrorBox e={err} />}
      <div className="overflow-x-auto"><table className="t">
        <thead><tr><th>ID</th><th>Name</th><th>Channel</th><th>Owner</th><th>Status</th><th>Objective</th><th>Notes</th><th /></tr></thead>
        <tbody>{c.data.campaigns.map((x: any) => {
          const d = { ...x, ...(draft[x.campaign_id] || {}) }; const dirty = !!draft[x.campaign_id];
          const set = (k: string, v: any) => setDraft({ ...draft, [x.campaign_id]: { ...(draft[x.campaign_id] || {}), [k]: v } });
          return (
            <tr key={x.campaign_id}>
              <td className="num text-xs">{x.campaign_id}{x.origin === "app" && <div className="text-[10px] text-amber">edited</div>}</td>
              <td><input className="inp min-w-[170px]" value={d.campaign_name} onChange={(e) => set("campaign_name", e.target.value)} /></td>
              <td className="text-xs text-slate">{x.channel}</td>
              <td><select className="inp" value={d.owner_id} onChange={(e) => set("owner_id", e.target.value)}>{c.data.owners.map((o: any) => <option key={o.owner_id} value={o.owner_id}>{o.owner_name}</option>)}</select></td>
              <td><select className="inp" value={d.status} onChange={(e) => set("status", e.target.value)}>{["active", "paused", "stopped", "scaling"].map((s) => <option key={s}>{s}</option>)}</select></td>
              <td><textarea className="inp h-14 min-w-[220px] text-xs" value={d.objective || ""} onChange={(e) => set("objective", e.target.value)} /></td>
              <td><textarea className="inp h-14 min-w-[160px] text-xs" value={d.notes || ""} onChange={(e) => set("notes", e.target.value)} placeholder="Decision notes" /></td>
              <td>{dirty && <button className="btn-teal !px-2 !py-1 text-xs" disabled={busy} onClick={() => run(async () => { await api("PATCH", `/api/campaigns/${x.campaign_id}`, draft[x.campaign_id]); const n = { ...draft }; delete n[x.campaign_id]; setDraft(n); })}>Save</button>}</td>
            </tr>
          );
        })}</tbody>
      </table></div>
    </Card>
  );
}

function Activity() {
  const [camp, setCamp] = useState("C02");
  const camps = useApi<any>("/api/campaigns");
  const rows = useApi<any[]>(`/api/activity?campaign=${camp}`);
  const { err, busy, run } = useAction();
  const [edit, setEdit] = useState<string | null>(null); const [ef, setEf] = useState<any>({});
  const blank = { activity_date: "2025-03-01", marketing_spend_inr: 0, impressions: 0, clicks: 0, landing_page_sessions: 0, registration_starts: 0, reported_reach: 0 };
  const [nf, setNf] = useState<any>(blank);
  const total = (rows.data || []).reduce((a, r) => a + (r.marketing_spend_inr || 0), 0);
  const F = ["marketing_spend_inr", "impressions", "clicks", "landing_page_sessions", "registration_starts"];
  return (
    <div className="grid gap-4 xl:grid-cols-4">
      <Card title="Log or adjust spend" className="xl:col-span-1">
        <div className="space-y-2">
          <select className="inp" value={camp} onChange={(e) => setCamp(e.target.value)}>{(camps.data?.campaigns || []).map((c: any) => <option key={c.campaign_id} value={c.campaign_id}>{c.campaign_name}</option>)}</select>
          <label className="lbl">Date (2025 history window)</label>
          <input type="date" className="inp" min="2025-01-15" max="2025-04-20" value={nf.activity_date} onChange={(e) => setNf({ ...nf, activity_date: e.target.value })} />
          {F.map((k) => <div key={k}><label className="lbl">{k.replace(/_/g, " ")}</label><input className="inp num" value={nf[k]} onChange={(e) => setNf({ ...nf, [k]: e.target.value })} /></div>)}
          {err && <p className="text-xs text-coral">{err}</p>}
          <button className="btn-primary w-full justify-center" disabled={busy} onClick={() => run(async () => { await api("POST", "/api/activity", { ...nf, campaign_id: camp }); setNf(blank); })}>Add activity row</button>
          <p className="text-[11px] text-slate">Negative spend = vendor credit (as in the source ledger).</p>
        </div>
      </Card>
      <Card title={`Daily marketing log — ${(camps.data?.campaigns || []).find((c: any) => c.campaign_id === camp)?.campaign_name ?? camp}`} className="xl:col-span-3" right={<span className="text-sm text-slate">Total spend <b className="num text-navy">{inr(total)}</b> · {n0(rows.data?.length)} days</span>}>
        {rows.error ? <ErrorBox e={rows.error} /> : !rows.data ? <Loading /> : (
          <div className="max-h-[620px] overflow-auto"><table className="t">
            <thead><tr><th>Date</th><th className="text-right">Spend ₹</th><th className="text-right">Impr.*</th><th className="text-right">Clicks*</th><th className="text-right">Sessions*</th><th className="text-right">Form starts*</th><th>Source</th><th /></tr></thead>
            <tbody>{rows.data.map((r) => edit === r.activity_id ? (
              <tr key={r.activity_id} className="bg-tint/60">
                <td><input type="date" className="inp" value={ef.activity_date} onChange={(e) => setEf({ ...ef, activity_date: e.target.value })} /></td>
                {F.map((k) => <td key={k}><input className="inp w-24 num" value={ef[k]} onChange={(e) => setEf({ ...ef, [k]: e.target.value })} /></td>)}
                <td className="whitespace-nowrap" colSpan={2}><button className="btn-teal !px-2 !py-1 text-xs" disabled={busy} onClick={() => run(async () => { await api("POST", "/api/activity", { ...ef, campaign_id: camp }); setEdit(null); })}>Save</button> <button className="btn-ghost !px-2 !py-1 text-xs" onClick={() => setEdit(null)}>Cancel</button></td>
              </tr>
            ) : (
              <tr key={r.activity_id}>
                <td className="num">{r.activity_date}</td><td className={`text-right num ${r.marketing_spend_inr < 0 ? "text-coral" : ""}`}>{inr(r.marketing_spend_inr)}</td>
                <td className="text-right num text-slate">{n0(r.impressions)}</td><td className="text-right num text-slate">{n0(r.clicks)}</td><td className="text-right num text-slate">{n0(r.landing_page_sessions)}</td><td className="text-right num text-slate">{n0(r.registration_starts)}</td>
                <td className="text-xs">{r.origin === "app" ? <span className="text-amber">edited in app</span> : <span className="text-mute">original</span>}</td>
                <td className="whitespace-nowrap"><button className="text-xs text-navy underline" onClick={() => { setEdit(r.activity_id); setEf(r); }}>Edit</button> <button className="text-xs text-coral underline" onClick={() => confirm("Delete this day's row?") && run(() => api("DELETE", `/api/activity/${r.activity_id}`))}>Delete</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        <p className="mt-2 text-[11px] text-slate">*Anonymous platform counts — not unique people. Editing a row updates every import-retry copy of that activity_id, so de-duplication stays correct.</p>
      </Card>
    </div>
  );
}

function Targets() {
  const t = useApi<any[]>("/api/targets");
  const { err, busy, run } = useAction();
  const [d, setD] = useState<Record<number, any>>({});
  if (!t.data) return <Loading />;
  const K = ["identified_external_people_goal", "registration_goal", "unique_external_visitors_goal", "marketing_budget_inr"];
  return (
    <Card title="Target versions (the version active on the selected date is used everywhere)">
      {err && <ErrorBox e={err} />}
      <table className="t">
        <thead><tr><th>Version</th><th>Effective from</th><th>Identified goal</th><th>Registration goal</th><th>Visitor goal</th><th>Budget ₹</th><th /></tr></thead>
        <tbody>{t.data.map((x) => {
          const v = { ...x, ...(d[x.row_id] || {}) };
          return (
            <tr key={x.row_id}>
              <td className="font-medium text-navy">{x.target_version}{x.origin === "app" && <div className="text-[10px] text-amber">edited</div>}</td>
              <td className="num text-xs">{x.effective_at.slice(0, 16)}</td>
              {K.map((k) => <td key={k}><input className="inp w-28 num" value={v[k]} onChange={(e) => setD({ ...d, [x.row_id]: { ...(d[x.row_id] || {}), [k]: e.target.value } })} /></td>)}
              <td>{d[x.row_id] && <button className="btn-teal !px-2 !py-1 text-xs" disabled={busy} onClick={() => run(async () => { await api("PATCH", `/api/targets/${x.row_id}`, d[x.row_id]); const n = { ...d }; delete n[x.row_id]; setD(n); })}>Save</button>}</td>
            </tr>
          );
        })}</tbody>
      </table>
    </Card>
  );
}

function Thresholds() {
  const t = useApi<any[]>("/api/thresholds");
  const { err, busy, run } = useAction();
  const [d, setD] = useState<Record<string, any>>({});
  if (!t.data) return <Loading />;
  const show = (x: any, k: string) => (x.unit === "ratio" ? Number(x[k]) : x[k]);
  return (
    <Card title="Decision rules — scale / change / stop" right={<span className="text-[11px] text-slate">Lower-is-better: green ≤ green value, red &gt; red value. Higher-is-better: green ≥ green value, red &lt; red value. Ratios as decimals (0.6 = 60%).</span>}>
      {err && <ErrorBox e={err} />}
      <div className="overflow-x-auto"><table className="t">
        <thead><tr><th>Rule</th><th>Bet</th><th>Direction</th><th>Green</th><th>Red</th><th>Min sample</th><th>Actions</th><th /></tr></thead>
        <tbody>{t.data.map((x) => {
          const v = { ...x, ...(d[x.id] || {}) };
          const set = (k: string, val: any) => setD({ ...d, [x.id]: { ...(d[x.id] || {}), [k]: val } });
          return (
            <tr key={x.id} className={x.measurable_in_2025 ? "" : "opacity-70"}>
              <td><div className="font-medium text-navy">{x.label}</div><div className="text-[11px] text-slate">{x.scope} · {x.unit}{!x.measurable_in_2025 && " · tracked live in 2027 (not in 2025 data)"}</div>{x.rationale && <div className="mt-1 max-w-[360px] text-[11px] text-slate">{x.rationale}</div>}</td>
              <td className="text-xs">{x.bet}</td><td className="text-xs">{x.direction.replace("_", " ")}</td>
              <td><input className="inp w-24 num" value={show(v, "green")} onChange={(e) => set("green", e.target.value)} /></td>
              <td><input className="inp w-24 num" value={show(v, "red")} onChange={(e) => set("red", e.target.value)} /></td>
              <td><input className="inp w-20 num" value={v.min_sample} onChange={(e) => set("min_sample", e.target.value)} /></td>
              <td className="max-w-[300px] text-[11px]"><div><b className="text-teal">Scale:</b> {x.action_scale}</div><div><b className="text-amber">Change:</b> {x.action_change}</div><div><b className="text-coral">Stop:</b> {x.action_stop}</div></td>
              <td>{d[x.id] && <button className="btn-teal !px-2 !py-1 text-xs" disabled={busy} onClick={() => run(async () => { await api("PATCH", `/api/thresholds/${x.id}`, d[x.id]); const n = { ...d }; delete n[x.id]; setD(n); })}>Save</button>}</td>
            </tr>
          );
        })}</tbody>
      </table></div>
    </Card>
  );
}

function Registrations() {
  const [term, setTerm] = useState(""); const [qs, setQs] = useState("");
  const found = useApi<any[]>(qs ? `/api/registrations?q=${encodeURIComponent(qs)}` : null);
  const [sel, setSel] = useState<string | null>(null);
  const hist = useApi<any[]>(sel ? `/api/registrations/${sel}` : null);
  const { err, busy, run } = useAction();
  const [ns, setNs] = useState({ status: "cancelled", effective_at: "2025-04-05T12:00" });
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card title="Find a registration (by ID, person ID or name — names can repeat)">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setQs(term); }}><input className="inp" placeholder="e.g. R0001, E0002 or Leena Kapoor" value={term} onChange={(e) => setTerm(e.target.value)} /><button className="btn-primary">Search</button></form>
        {found.data && <table className="t mt-3"><thead><tr><th>Registration</th><th>Person</th><th>Campaign</th><th>Final status</th></tr></thead><tbody>{found.data.map((r) => (
          <tr key={r.registration_id} className={`cursor-pointer ${sel === r.registration_id ? "bg-teal/5" : ""}`} onClick={() => setSel(r.registration_id)}><td className="num">{r.registration_id}</td><td>{r.person_name} <span className="text-[11px] text-mute">{r.person_id}</span></td><td className="text-xs">{r.campaign_name}</td><td><Pill s={r.current_status === "confirmed" ? "green" : r.current_status === "cancelled" ? "red" : "amber"}>{r.current_status}</Pill></td></tr>
        ))}</tbody></table>}
      </Card>
      <Card title={sel ? `Status history — ${sel}` : "Status history"}>
        {!sel ? <p className="text-sm text-slate">Select a registration to see and change its status timeline. A new status is added as a new full-state version (history is never overwritten), so past snapshots stay correct.</p> : !hist.data ? <Loading /> : (
          <>
            <table className="t"><thead><tr><th>Effective at</th><th>Status</th><th>Version</th></tr></thead><tbody>{hist.data.map((h) => <tr key={h.history_id}><td className="num text-xs">{h.effective_at.slice(0, 16)}</td><td>{h.status}</td><td className="text-xs text-slate">{h.history_id}{h.origin === "app" && <span className="text-amber"> · app</span>}</td></tr>)}</tbody></table>
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <div><div className="lbl">New status</div><select className="inp" value={ns.status} onChange={(e) => setNs({ ...ns, status: e.target.value })}>{["interested", "confirmed", "cancelled", "waitlisted"].map((s) => <option key={s}>{s}</option>)}</select></div>
              <div><div className="lbl">Effective at (IST)</div><input type="datetime-local" className="inp" value={ns.effective_at} onChange={(e) => setNs({ ...ns, effective_at: e.target.value })} /></div>
              <button className="btn-teal" disabled={busy} onClick={() => run(() => api("POST", `/api/registrations/${sel}`, { status: ns.status, effective_at: `${ns.effective_at}:00+05:30` }))}>Add status version</button>
            </div>
            {err && <p className="mt-2 text-xs text-coral">{err}</p>}
          </>
        )}
      </Card>
    </div>
  );
}
