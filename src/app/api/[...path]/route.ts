import { NextRequest, NextResponse, after } from "next/server";
import * as svc from "@/lib/service";
import { resetData } from "@/lib/db";
import { chat } from "@/lib/copilot";
import { runCase, startRun, finishRun, getRun } from "@/lib/selftest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300; // Vercel Hobby maximum with Fluid compute

type Ctx = { params: Promise<{ path: string[] }> };
const ok = (data: any, status = 200) => NextResponse.json(data, { status, headers: { "cache-control": "no-store" } });
const bad = (e: any, status = 400) => NextResponse.json({ error: e?.message || String(e) }, { status });

async function handle(req: NextRequest, { params }: Ctx) {
  const { path } = await params;
  const [a, b, c] = path;
  const m = req.method;
  const sp = req.nextUrl.searchParams;
  const asOf = sp.get("asOf");
  const body = m === "GET" || m === "DELETE" ? null : await req.json().catch(() => ({}));
  try {
    if (a === "overview" && m === "GET") return ok(await svc.overview(asOf));
    if (a === "channels" && m === "GET") return ok(await svc.channelTable(asOf, sp.get("campaign")));
    if (a === "owners" && m === "GET") return ok(await svc.ownerTable(asOf));
    if (a === "signals" && m === "GET") return ok(await svc.signals(asOf, sp.get("alerts") === "1"));
    if (a === "timeseries" && m === "GET") return ok(await svc.timeseries({ start: sp.get("start") || undefined, end: sp.get("end") || undefined, interval: (sp.get("interval") as any) || "week", campaign_id: sp.get("campaign") || undefined }));
    if (a === "plan") {
      if (m === "GET") return ok(await svc.plan());
      if (m === "POST") return ok(await svc.plan(body || {}));            // what-if, not saved
      if (m === "PUT") { await svc.savePlan("user", body || {}); return ok(await svc.plan()); }
    }
    if (a === "campaigns") {
      if (m === "GET" && !b) return ok({ campaigns: await svc.listCampaigns(), owners: svc.ownerList() });
      if (m === "PATCH" && b) return ok(await svc.updateCampaign("user", b, body));
    }
    if (a === "activity") {
      if (m === "GET") return ok(await svc.listActivity(sp.get("campaign") || undefined, Number(sp.get("limit")) || 400));
      if (m === "POST") return ok(await svc.upsertActivity("user", body));
      if (m === "DELETE" && b) return ok(await svc.deleteActivity("user", b));
    }
    if (a === "targets") {
      if (m === "GET") return ok(await svc.listTargets());
      if (m === "PATCH" && b) return ok(await svc.updateTarget("user", Number(b), body));
    }
    if (a === "tasks") {
      if (m === "GET") return ok(await svc.listTasks({ status: sp.get("status") || undefined, owner_name: sp.get("owner") || undefined }));
      if (m === "POST") return ok(await svc.createTask(body?.created_by === "copilot" ? "copilot" : "user", body), 201);
      if (m === "PATCH" && b) return ok(await svc.updateTask("user", Number(b), body));
      if (m === "DELETE" && b) return ok(await svc.deleteTask("user", Number(b)));
    }
    if (a === "thresholds") {
      if (m === "GET") return ok(await (await import("@/lib/db")).loadThresholds());
      if (m === "PATCH" && b) return ok(await svc.updateThreshold("user", b, body));
    }
    if (a === "registrations") {
      if (m === "GET" && !b) return ok(await svc.findRegistrations(sp.get("q") || ""));
      if (m === "GET" && b) return ok(await svc.registrationHistory(b));
      if (m === "POST" && b) return ok(await svc.addStatusVersion("user", b, body?.status, body?.effective_at));
    }
    if (a === "selftest" && m === "GET") { // always 200 so the report is readable by plain HTTP clients
      if (sp.get("run")) return ok(await getRun(Number(sp.get("run"))));
      const n = Number(sp.get("case")), keep = sp.get("keep") === "1", part = sp.get("part") ? Number(sp.get("part")) : undefined, runs = sp.get("runs") ? Number(sp.get("runs")) : undefined;
      if (sp.get("wait") === "1") { const t0 = Date.now(); try { return ok(await runCase(n, { keep, part, runs })); } catch (e: any) { return ok({ case: n, pass: false, error: e?.message || String(e), ms: Date.now() - t0 }); } }
      // default: start in the background and return a run id; poll /api/selftest?run=<id>
      const id = await startRun(n);
      after(async () => { const t0 = Date.now(); let r: any; try { r = await runCase(n, { keep, part, runs }); } catch (e: any) { r = { case: n, pass: false, error: e?.message || String(e), ms: Date.now() - t0 }; } await finishRun(id, r); });
      return ok({ run: id, case: n, status: "running", poll: `/api/selftest?run=${id}` });
    }
    if (a === "meta" && m === "GET") return ok(await svc.meta());
    if (a === "health" && m === "GET") return ok(await svc.dataHealth());
    if (a === "audit" && m === "GET") return ok(await svc.auditLog(Number(sp.get("limit")) || 50));
    if (a === "reset" && m === "POST") { await resetData(body?.scope === "all" ? "all" : "data"); return ok({ reset: body?.scope === "all" ? "all" : "data" }); }
    if (a === "copilot" && m === "POST") {
      const msg = String(body?.message || "").slice(0, 2000);
      if (!msg.trim()) return bad("Empty message");
      const history = Array.isArray(body?.history) ? body.history.filter((t: any) => (t.role === "user" || t.role === "model") && typeof t.text === "string").map((t: any) => ({ role: t.role, text: t.text.slice(0, 4000) })) : [];
      const ctx = { as_of: svc.clampDay(body?.as_of), page: String(body?.page || "Overview").slice(0, 40) };
      if (!body?.stream) return ok(await chat(history, msg, ctx));
      // NDJSON stream: progress events while tools run, then the final result
      const enc = new TextEncoder();
      const stream = new ReadableStream({
        async start(ctrl) {
          const send = (o: any) => { try { ctrl.enqueue(enc.encode(JSON.stringify(o) + "\n")); } catch {} };
          try { const r = await chat(history, msg, ctx, (e) => send(e)); send({ type: "result", ...r }); }
          catch (e: any) { send({ type: "error", error: e?.message || String(e) }); }
          finally { ctrl.close(); }
        },
      });
      return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
    }
    return bad(`No route for ${m} /api/${path.join("/")}`, 404);
  } catch (e: any) {
    const status = /Gemini API/.test(e?.message) ? 502 : 400;
    return bad(e, status);
  }
}

export const GET = handle, POST = handle, PUT = handle, PATCH = handle, DELETE = handle;
