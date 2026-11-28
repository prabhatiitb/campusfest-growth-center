"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import Copilot from "./copilot";
import { useApi } from "@/lib/client";

const AsOfCtx = createContext<{ asOf: string; setAsOf: (d: string) => void }>({ asOf: "2025-04-20", setAsOf: () => {} });
export const useAsOf = () => useContext(AsOfCtx);
const CopilotCtx = createContext<{ open: boolean; setOpen: (b: boolean) => void; ask: (q: string) => void }>({ open: false, setOpen: () => {}, ask: () => {} });
export const useCopilot = () => useContext(CopilotCtx);

const NAV = [
  { href: "/", label: "Overview" },
  { href: "/channels", label: "Channels & diagnosis" },
  { href: "/plan", label: "2027 Planner" },
  { href: "/execution", label: "Execution" },
  { href: "/data", label: "Data & rules" },
];
const QUICK = [
  { d: "2025-02-15", l: "15 Feb" }, { d: "2025-03-15", l: "15 Mar" }, { d: "2025-04-11", l: "Eve of fest" }, { d: "2025-04-20", l: "Final" },
];
export const pageName = (p: string) => NAV.find((n) => (n.href === "/" ? p === "/" : p.startsWith(n.href)))?.label ?? "Overview";

export default function Shell({ children }: { children: React.ReactNode }) {
  const [asOf, setAsOfState] = useState("2025-04-20");
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const path = usePathname();
  useEffect(() => { try { const s = localStorage.getItem("gc-asof"); if (s) setAsOfState(s); } catch {} }, []);
  const setAsOf = (d: string) => { if (!d) return; setAsOfState(d); try { localStorage.setItem("gc-asof", d); } catch {} };
  const ask = (q: string) => { setOpen(true); setPending(q); };
  const meta = useApi<any>("/api/meta");
  const edited = meta.data?.edited_rows > 0;
  return (
    <AsOfCtx.Provider value={{ asOf, setAsOf }}>
      <CopilotCtx.Provider value={{ open, setOpen, ask }}>
        <div className={`min-h-screen transition-[padding] ${open ? "lg:pr-[430px]" : ""}`}>
          <header className="sticky top-0 z-30 border-b border-line bg-white/95 backdrop-blur">
            <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3">
              <Link href="/" className="flex items-center gap-2.5">
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-navy text-[13px] font-bold text-white">GC</span>
                <span className="leading-tight">
                  <span className="block text-[15px] font-semibold text-navy">CampusFest Growth Center</span>
                  <span className="block text-[11px] text-slate">Attendee growth · 2025 history → 2027 Mumbai plan</span>
                </span>
              </Link>
              <nav className="flex flex-wrap gap-1">
                {NAV.map((n) => {
                  const on = n.href === "/" ? path === "/" : path.startsWith(n.href);
                  return <Link key={n.href} href={n.href} className={`rounded-md px-3 py-1.5 text-sm ${on ? "bg-navy text-white" : "text-slate hover:bg-tint hover:text-navy"}`}>{n.label}</Link>;
                })}
              </nav>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                {edited && <Link href="/data#audit" title="Shared demo: edits are visible to every reviewer. 'Restore original 2025 data' on Data & rules resets." className="rounded-md border border-amber/60 bg-amber/10 px-2 py-1 text-xs font-medium text-amber">{meta.data.audit_since_reset} edit{meta.data.audit_since_reset === 1 ? "" : "s"} in audit trail · {meta.data.edited_rows} rows changed</Link>}
                <Link href="/method" className={`rounded-md px-2 py-1 text-xs ${path.startsWith("/method") ? "bg-navy text-white" : "text-slate underline hover:text-navy"}`}>README / Method</Link>
                <span className="lbl">As of</span>
                <input type="date" className="inp w-[150px] num" min="2025-01-15" max="2025-04-20" value={asOf} onChange={(e) => setAsOf(e.target.value)} aria-label="Snapshot date" />
                <div className="hidden xl:flex gap-1">
                  {QUICK.map((q) => <button key={q.d} onClick={() => setAsOf(q.d)} className={`rounded-md border px-2 py-1 text-xs ${asOf === q.d ? "border-teal bg-teal/10 text-teal" : "border-line text-slate hover:bg-tint"}`}>{q.l}</button>)}
                </div>
                <button onClick={() => setOpen(!open)} className="btn-teal">{open ? "Close Copilot" : "Ask Copilot"}</button>
              </div>
            </div>
          </header>
          <main className="mx-auto max-w-[1440px] px-5 py-5">{children}</main>
          <footer className="mx-auto max-w-[1440px] px-5 pb-6 text-[11px] text-mute">
            Fictional CampusFest 2025 dataset · every figure recomputed live from the database, de-duplicated and point-in-time (end of the selected day, IST) · built for the RISA Growth APM case by Prabhat Kumar (23B0660)
          </footer>
        </div>
        <Copilot open={open} onClose={() => setOpen(false)} pending={pending} clearPending={() => setPending(null)} asOf={asOf} page={pageName(path)} />
      </CopilotCtx.Provider>
    </AsOfCtx.Provider>
  );
}
