"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/client";

type Draft = { title: string; description: string; owner_name: string | null; due_date: string | null; priority: string; campaign_id: string | null; bet: string | null; metric: string | null; rationale: string; state?: "open" | "saved" | "discarded"; saved_id?: number };
type Trace = { name: string; args: any; ok: boolean; summary: string };
type Msg = { role: "user" | "model"; text: string; trace?: Trace[]; drafts?: Draft[]; error?: boolean; ms?: number; fallback?: boolean };

// Reads the NDJSON progress stream from /api/copilot; calls onStep for each tool/status event.
async function askStream(payload: any, onStep: (s: string, kind: "status" | "tool") => void) {
  const res = await fetch("/api/copilot", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...payload, stream: true }) });
  if (!res.ok || !res.body) { const j = await res.json().catch(() => ({})); throw new Error(j.error || (res.status === 504 ? "The server took too long. Please ask again." : `Request failed (${res.status})`)); }
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = ""; let final: any = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      const ev = JSON.parse(line);
      if (ev.type === "status") onStep(ev.text, "status"); else if (ev.type === "tool") onStep(ev.label, "tool");
      else if (ev.type === "result") final = ev; else if (ev.type === "error") throw new Error(ev.error);
    }
    if (done) break;
  }
  if (!final) throw new Error("The answer stream ended early. Please ask again.");
  return final;
}

const SUGGEST = [
  "Which campaigns are underperforming as of this date, and why?",
  "Why is Paid Social flagged? Compare it with College Partnerships.",
  "What are the top 2 actions this week? Create a task for the first one.",
  "Are we on track for the visitor goal? What's the projection based on?",
  "What if we move ₹20k from Paid Social to Student Referrals in the 2027 plan?",
  "How much cash did we actually collect in the bank?",
];
const OWNERS = ["Meera Iyer", "Arjun Verma", "Nisha Rao", "Dev Malhotra", "Riya Kapoor", "Kabir Shah"];

function Rich({ text }: { text: string }) {
  const lines = text.split(/\n/);
  return (
    <div className="space-y-1.5 text-[13.5px] leading-relaxed">
      {lines.map((ln, i) => {
        const isBullet = /^\s*([-*•]|\d+\.)\s+/.test(ln);
        const body = ln.replace(/^\s*([-*•])\s+/, "");
        const parts = body.split(/(\*\*[^*]+\*\*)/g).map((p, j) => p.startsWith("**") && p.endsWith("**") ? <strong key={j} className="text-navy">{p.slice(2, -2)}</strong> : <span key={j}>{p}</span>);
        if (!ln.trim()) return <div key={i} className="h-1" />;
        return isBullet ? <div key={i} className="flex gap-2 pl-1"><span className="text-teal">•</span><span>{parts}</span></div> : <p key={i}>{parts}</p>;
      })}
    </div>
  );
}

function DraftCard({ d, onChange }: { d: Draft; onChange: (d: Draft) => void }) {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  if (d.state === "saved") return <div className="rounded-lg border border-teal/40 bg-teal/5 p-3 text-sm"><b className="text-teal">Task #{d.saved_id} created</b> — “{d.title}”. <Link href="/execution" className="underline text-navy">Open in Execution →</Link></div>;
  if (d.state === "discarded") return <div className="rounded-lg border border-line bg-tint p-2 text-xs text-slate">Draft discarded — nothing was saved.</div>;
  const set = (k: keyof Draft, v: any) => onChange({ ...d, [k]: v });
  const confirm = async () => {
    setBusy(true); setErr(null);
    try { const r = await api("POST", "/api/tasks", { ...d, created_by: "copilot", status: "todo" }); onChange({ ...d, state: "saved", saved_id: r.id }); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="rounded-lg border border-amber/50 bg-amber/5 p-3">
      <div className="mb-2 flex items-center justify-between"><span className="lbl text-amber">Draft task — not saved yet</span>{d.bet && <span className="rounded bg-white px-1.5 py-0.5 text-[11px] text-slate border border-line">{d.bet}</span>}</div>
      <input className="inp mb-2 font-medium" value={d.title} onChange={(e) => set("title", e.target.value)} />
      <textarea className="inp mb-2 h-20 text-[13px]" value={d.description} onChange={(e) => set("description", e.target.value)} />
      <div className="grid grid-cols-3 gap-2">
        <select className="inp" value={d.owner_name || ""} onChange={(e) => set("owner_name", e.target.value)}><option value="">Owner…</option>{[...new Set([...(d.owner_name ? [d.owner_name] : []), ...OWNERS])].map((o) => <option key={o}>{o}</option>)}</select>
        <input type="date" className="inp" value={d.due_date || ""} onChange={(e) => set("due_date", e.target.value)} />
        <select className="inp" value={d.priority} onChange={(e) => set("priority", e.target.value)}>{["low", "medium", "high"].map((p) => <option key={p}>{p}</option>)}</select>
      </div>
      {err && <p className="mt-2 text-xs text-coral">{err}</p>}
      <div className="mt-3 flex gap-2"><button disabled={busy} onClick={confirm} className="btn-teal">{busy ? "Saving…" : "Confirm & create task"}</button><button onClick={() => onChange({ ...d, state: "discarded" })} className="btn-ghost">Discard</button></div>
    </div>
  );
}

export default function Copilot({ open, onClose, pending, clearPending, asOf, page }: { open: boolean; onClose: () => void; pending: string | null; clearPending: () => void; asOf: string; page: string }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<string[]>([]); const [status, setStatus] = useState("");
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { try { const s = sessionStorage.getItem("gc-chat"); if (s) setMsgs(JSON.parse(s)); } catch {} }, []);
  useEffect(() => { try { sessionStorage.setItem("gc-chat", JSON.stringify(msgs.slice(-40))); } catch {} end.current?.scrollIntoView({ behavior: "smooth" }); }, [msgs]);
  useEffect(() => { if (pending && !busy) { send(pending); clearPending(); } /* eslint-disable-next-line */ }, [pending]);

  async function send(text: string) {
    const q = text.trim(); if (!q || busy) return;
    const history = msgs.filter((m) => !m.error).map((m) => ({ role: m.role, text: m.text }));
    setMsgs((m) => [...m, { role: "user", text: q }]); setInput(""); setBusy(true); setSteps([]); setStatus("Thinking…");
    const t0 = Date.now();
    try {
      const r = await askStream({ message: q, history, as_of: asOf, page }, (s, kind) => kind === "tool" ? setSteps((x) => (x.includes(s) ? x : [...x, s])) : setStatus(s));
      setMsgs((m) => [...m, { role: "model", text: r.text, trace: r.trace, ms: Date.now() - t0, fallback: !!r.fallback, drafts: (r.drafts || []).map((d: Draft) => ({ ...d, state: "open" })) }]);
    } catch (e: any) { setMsgs((m) => [...m, { role: "model", text: `Copilot error: ${e.message}`, error: true }]); }
    finally { setBusy(false); }
  }
  const updateDraft = (mi: number, di: number, d: Draft) => setMsgs((m) => m.map((x, i) => i !== mi ? x : { ...x, drafts: x.drafts!.map((y, j) => (j === di ? d : y)) }));

  return (
    <aside className={`fixed right-0 top-0 z-40 flex h-full w-full max-w-[430px] flex-col border-l border-line bg-white shadow-xl transition-transform ${open ? "translate-x-0" : "translate-x-full"}`} aria-hidden={!open}>
      <div className="flex items-start justify-between border-b border-line px-4 py-3">
        <div>
          <div className="text-[15px] font-semibold text-navy">Growth Copilot</div>
          <div className="text-[11px] text-slate">Grounded in live app data · as of <b className="num">{asOf}</b> · {page}</div>
        </div>
        <div className="flex gap-1">
          <button className="btn-ghost !px-2 !py-1 text-xs" onClick={() => setMsgs([])}>New chat</button>
          <button className="btn-ghost !px-2 !py-1 text-xs" onClick={onClose}>✕</button>
        </div>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {!msgs.length && (
          <div>
            <p className="mb-3 text-sm text-slate">Ask about performance, bottlenecks, what to scale or stop, or what-if plans. Every number comes from the database at the selected date; I'll say when the data can't answer.</p>
            <div className="space-y-2">{SUGGEST.map((s) => <button key={s} onClick={() => send(s)} className="block w-full rounded-lg border border-line px-3 py-2 text-left text-[13px] text-ink hover:border-teal hover:bg-teal/5">{s}</button>)}</div>
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={m.role === "user" ? "flex justify-end" : ""}>
            {m.role === "user" ? <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-navy px-3 py-2 text-[13.5px] text-white">{m.text}</div> : (
              <div className={`space-y-2 ${m.error ? "text-coral" : ""}`}>
                <Rich text={m.text} />
                {!!m.trace?.length && (
                  <details className="text-[11px] text-slate">
                    <summary className="cursor-pointer select-none">Data used ({m.trace.length} {m.trace.length === 1 ? "query" : "queries"}){m.ms ? ` · ${(m.ms / 1000).toFixed(1)} s` : ""}</summary>
                    <ul className="mt-1 space-y-1">{m.trace.map((t, j) => <li key={j} className="rounded bg-tint px-2 py-1 font-mono"><span className={t.ok ? "text-teal" : "text-coral"}>{t.name}</span>({Object.entries(t.args || {}).map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`).join(", ").slice(0, 160)})</li>)}</ul>
                  </details>
                )}
                {m.drafts?.map((d, j) => <DraftCard key={j} d={d} onChange={(nd) => updateDraft(i, j, nd)} />)}
              </div>
            )}
          </div>
        ))}
        {busy && (
          <div className="space-y-1 text-[12.5px] text-slate">
            {steps.map((s) => <div key={s} className="flex items-center gap-2"><span className="text-teal">✓</span>{s}</div>)}
            <div className="flex items-center gap-2"><span className="h-2 w-2 animate-pulse rounded-full bg-teal" />{status || "Thinking…"}</div>
          </div>
        )}
        <div ref={end} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); send(input); }} className="border-t border-line p-3">
        <div className="flex gap-2">
          <input className="inp" placeholder="Ask the Copilot…" value={input} onChange={(e) => setInput(e.target.value)} disabled={busy} />
          <button className="btn-primary" disabled={busy || !input.trim()}>Send</button>
        </div>
      </form>
    </aside>
  );
}
