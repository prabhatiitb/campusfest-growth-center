"use client";
import { useCopilot } from "./shell";

export type Status = "green" | "amber" | "red" | "insufficient_data" | "not_measurable";
const STYLE: Record<string, string> = {
  green: "bg-teal/10 text-teal border-teal/30", amber: "bg-amber/10 text-amber border-amber/30", red: "bg-coral/10 text-coral border-coral/30",
  insufficient_data: "bg-tint text-slate border-line", not_measurable: "bg-tint text-mute border-line",
};
const LABEL: Record<string, string> = { green: "Scale", amber: "Change", red: "Stop", insufficient_data: "Too few", not_measurable: "2027 only" };
export function Pill({ s, children }: { s: Status | string; children?: React.ReactNode }) {
  return <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${STYLE[s] || STYLE.insufficient_data}`}>
    <span className={`h-1.5 w-1.5 rounded-full ${s === "green" ? "bg-teal" : s === "amber" ? "bg-amber" : s === "red" ? "bg-coral" : "bg-mute"}`} />{children ?? LABEL[s] ?? s}</span>;
}
export function Card({ title, right, children, className = "" }: { title?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return <section className={`card p-4 ${className}`}>{(title || right) && <div className="mb-3 flex items-center justify-between gap-3"><h2 className="card-h">{title}</h2>{right}</div>}{children}</section>;
}
export function Kpi({ label, value, sub, progress, tone = "navy" }: { label: string; value: React.ReactNode; sub?: React.ReactNode; progress?: number | null; tone?: "navy" | "teal" | "amber" | "coral" }) {
  const bar = progress === null || progress === undefined ? null : Math.max(0, Math.min(1, progress));
  const col = tone === "teal" ? "bg-teal" : tone === "amber" ? "bg-amber" : tone === "coral" ? "bg-coral" : "bg-navy";
  return (
    <div className="card p-4">
      <div className="lbl">{label}</div>
      <div className="mt-1 text-2xl font-semibold text-navy num">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-slate">{sub}</div>}
      {bar !== null && <div className="mt-3 h-1.5 rounded-full bg-tint"><div className={`h-1.5 rounded-full ${col}`} style={{ width: `${bar * 100}%` }} /></div>}
    </div>
  );
}
export function AskButton({ q, children = "Ask Copilot" }: { q: string; children?: React.ReactNode }) {
  const { ask } = useCopilot();
  return <button onClick={() => ask(q)} className="rounded-md border border-teal/40 px-2 py-0.5 text-[11px] font-medium text-teal hover:bg-teal/5">{children}</button>;
}
export function Loading({ what = "data" }: { what?: string }) { return <div className="py-10 text-center text-sm text-slate">Loading {what}…</div>; }
export function ErrorBox({ e }: { e: string }) { return <div className="rounded-lg border border-coral/40 bg-coral/5 p-3 text-sm text-coral">{e}</div>; }
export const toneFor = (r: number | null | undefined) => r === null || r === undefined ? "navy" : r >= 0.95 ? "teal" : r >= 0.8 ? "amber" : "coral";
