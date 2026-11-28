"use client";
import { useState } from "react";
import { api, useApi, n0 } from "@/lib/client";
import { Card, Loading, ErrorBox } from "@/components/ui";

export default function DataPage() {
  const h = useApi<any>("/api/health");
  const log = useApi<any[]>("/api/audit?limit=60");
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null);
  const reset = async (scope: "data" | "all") => {
    if (!confirm(scope === "all" ? "Restore the original 2025 data AND clear tasks, thresholds and the plan?" : "Restore the original 2025 tables (tasks, thresholds and plan are kept)?")) return;
    setBusy(true); try { await api("POST", "/api/reset", { scope }); setMsg(`Reset done (${scope}).`); } catch (e: any) { setMsg(e.message); } finally { setBusy(false); }
  };
  if (h.error) return <ErrorBox e={h.error} />;
  if (!h.data) return <Loading what="data health" />;
  const d = h.data;
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-navy">Data, definitions & audit trail</h1>
        <p className="text-sm text-slate">How every number in the app is cleaned and counted — the same rules the Copilot follows.</p>
        <p className="mt-1 rounded-md border border-amber/50 bg-amber/5 px-2 py-1 text-xs text-amber">Shared demo: edits are visible to every reviewer. ‘Restore original 2025 data’ resets.</p>
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Import-retry duplicates removed (by stable ID)">
          <div className="overflow-x-auto"><table className="t"><thead><tr><th>Table</th><th className="text-right">Raw rows</th><th className="text-right">Unique IDs</th><th className="text-right">Removed</th></tr></thead>
            <tbody>{Object.entries(d.duplicate_rows_removed).map(([k, v]: any) => <tr key={k}><td>{k}</td><td className="text-right num">{n0(v.raw_rows)}</td><td className="text-right num">{n0(v.unique_ids)}</td><td className={`text-right num ${v.duplicates_removed ? "font-semibold text-coral" : "text-slate"}`}>{n0(v.duplicates_removed)}</td></tr>)}</tbody></table></div>
        </Card>
        <Card title="Who counts">
          <div className="lbl mb-1">People by type (only external count toward targets)</div>
          <table className="t mb-3"><tbody>{Object.entries(d.person_types).map(([k, v]: any) => <tr key={k}><td>{k}</td><td className="text-right num">{n0(v)}</td></tr>)}</tbody></table>
          <div className="lbl mb-1">Check-in outcomes (only admitted + verified = attendance)</div>
          <table className="t"><tbody>{Object.entries(d.checkin_outcomes_deduped).map(([k, v]: any) => <tr key={k}><td>{k}</td><td className="text-right num">{n0(v)}</td></tr>)}</tbody></table>
        </Card>
        <Card title="Reset for testing">
          <p className="mb-3 text-sm text-slate">Rows edited in the app: {Object.entries(d.rows_edited_in_app).map(([k, v]: any) => `${k} ${v}`).join(" · ")}.</p>
          <div className="flex flex-col gap-2">
            <button className="btn-ghost" disabled={busy} onClick={() => reset("data")}>Restore original 2025 data</button>
            <button className="btn-danger" disabled={busy} onClick={() => reset("all")}>Full reset (data + tasks + rules + plan)</button>
          </div>
          {msg && <p className="mt-2 text-sm text-teal">{msg}</p>}
        </Card>
      </div>
      <Card title="Counting rules">
        <ol className="list-decimal space-y-1 pl-5 text-sm">{d.rules.map((r: string) => <li key={r}>{r}</li>)}</ol>
      </Card>
      <div id="audit" />
      <Card title="Audit trail — every change made in the app">
        {!log.data ? <Loading /> : !log.data.length ? <p className="text-sm text-slate">No edits yet.</p> : (
          <div className="max-h-[420px] overflow-auto"><table className="t"><thead><tr><th>When (UTC)</th><th>Actor</th><th>Action</th><th>Entity</th><th>Detail</th></tr></thead>
            <tbody>{log.data.map((l) => <tr key={l.id}><td className="num text-xs">{l.at.slice(0, 19)}</td><td className="text-xs">{l.actor}</td><td className="text-xs">{l.action}</td><td className="text-xs">{l.entity} {l.entity_id}</td><td className="max-w-[520px] truncate font-mono text-[11px] text-slate">{JSON.stringify(l.detail)}</td></tr>)}</tbody></table></div>
        )}
      </Card>
    </div>
  );
}
