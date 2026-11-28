"use client";
import { useCallback, useEffect, useRef, useState } from "react";

export const EVT = "gc:data-changed";
export function notifyChanged() { if (typeof window !== "undefined") window.dispatchEvent(new Event(EVT)); }

export async function api<T = any>(method: string, url: string, body?: any): Promise<T> {
  const r = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || (r.status === 504 ? "The server took too long (time limit). Try a narrower question or ask again." : `Request failed (${r.status})`));
  if (method !== "GET" && !(method === "POST" && url.startsWith("/api/plan")) && !url.startsWith("/api/copilot")) notifyChanged();
  return j as T;
}

export function useApi<T = any>(url: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!url) return;
    const my = ++seq.current; // ignore responses that arrive after a newer request (fast date changes)
    setLoading(true);
    try { const d = await api<T>("GET", url); if (my === seq.current) { setData(d); setError(null); } }
    catch (e: any) { if (my === seq.current) setError(e.message); }
    finally { if (my === seq.current) setLoading(false); }
  }, [url]);
  useEffect(() => { load(); }, [load]);
  // refresh after any edit in this tab, and when the tab regains focus (shared demo: another reviewer may have edited)
  useEffect(() => { const h = () => load(); window.addEventListener(EVT, h); window.addEventListener("focus", h); return () => { window.removeEventListener(EVT, h); window.removeEventListener("focus", h); }; }, [load]);
  return { data, error, loading, reload: load };
}

export const inr = (v: number | null | undefined, d = 0) => v === null || v === undefined || Number.isNaN(v) ? "—" : "₹" + Number(v).toLocaleString("en-IN", { maximumFractionDigits: d });
export const n0 = (v: number | null | undefined) => v === null || v === undefined ? "—" : Number(v).toLocaleString("en-IN", { maximumFractionDigits: 0 });
export const pct = (v: number | null | undefined, d = 1) => v === null || v === undefined ? "—" : (v * 100).toFixed(d) + "%";
export const short = (v: number) => v >= 1e5 ? (v / 1e5).toFixed(2).replace(/\.?0+$/, "") + "L" : v >= 1e3 ? (v / 1e3).toFixed(1).replace(/\.0$/, "") + "k" : String(Math.round(v));

export function fmt(v: number | null | undefined, unit: string) {
  if (v === null || v === undefined) return "—";
  if (unit === "INR") return inr(v);
  if (unit === "ratio") return pct(v);
  if (unit === "pts") return `${v > 0 ? "+" : ""}${v.toFixed(1)} pts`;
  return n0(v);
}
