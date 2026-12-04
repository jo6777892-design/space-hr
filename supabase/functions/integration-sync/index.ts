// integration-sync: connects SPACE HR to an external system. Only the company owner (hr) or the
// accountant can run it, and only for their own company's integrations.
//
// Odoo (JSON-RPC, works with Odoo Online / Odoo.sh / self-hosted, version 14+):
//   test            -> logs in with the user + API key
//   sync_employees  -> creates / updates hr.employee records (matched on the badge "barcode" = employee code)
//   push_payroll    -> posts the month's saved payroll run as one journal entry (account.move)
//                      needs settings: journal_id, expense_account (code), payable_account (code)
// Webhook (any other system: ERPNext, SAP, Zoho, Make/Zapier, a custom API ...):
//   test / sync_employees / push_payroll -> POST JSON to the URL, signed with HMAC-SHA256 of the
//   body in the "X-SpaceHR-Signature" header using the integration secret.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isPrivateHost = (host: string) =>
  /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[)/i.test(host) ||
  host.endsWith(".internal") || host.endsWith(".local") || !host.includes(".");

const hmac = async (secret: string, body: string) => {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
};

const fetchWithTimeout = async (url: string, init: RequestInit, ms = 20000) => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal, redirect: "error" });
  } finally {
    clearTimeout(t);
  }
};

class Odoo {
  uid = 0;
  constructor(private url: string, private db: string, private user: string, private key: string) {}
  private async call(service: string, method: string, args: unknown[]) {
    const res = await fetchWithTimeout(`${this.url}/jsonrpc`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "call", params: { service, method, args }, id: Date.now() }),
    });
    if (!res.ok) throw new Error(`Odoo HTTP ${res.status}`);
    const body = await res.json();
    if (body.error) throw new Error(body.error?.data?.message || body.error?.message || "Odoo error");
    return body.result;
  }
  async login() {
    const uid = await this.call("common", "login", [this.db, this.user, this.key]);
    if (!uid) throw new Error("Odoo rejected the login (check database, user and API key).");
    this.uid = uid;
    return uid;
  }
  exec(model: string, method: string, args: unknown[], kwargs: Record<string, unknown> = {}) {
    return this.call("object", "execute_kw", [this.db, this.uid, this.key, model, method, args, kwargs]);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "Unauthorized" }, 401);
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData } = await userClient.auth.getUser();
  if (!authData?.user) return json({ error: "Unauthorized" }, 401);

  const payload = await req.json().catch(() => ({}));
  const integrationId = String(payload?.integration_id || "");
  const action = String(payload?.action || "");
  if (!UUID_RE.test(integrationId) || !["test", "sync_employees", "push_payroll"].includes(action)) {
    return json({ error: "Invalid request" }, 400);
  }

  const { data: actor } = await admin.from("profiles").select("id, company_id, role").eq("id", authData.user.id).maybeSingle();
  if (!actor || !["hr", "accountant"].includes(actor.role)) return json({ error: "Not allowed" }, 403);

  const { data: integ } = await admin.from("integrations").select("*")
    .eq("id", integrationId).eq("company_id", actor.company_id).maybeSingle();
  if (!integ) return json({ error: "Integration not found" }, 404);
  if (!integ.is_active) return json({ error: "This integration is turned off" }, 400);

  const host = new URL(integ.base_url).hostname;
  if (isPrivateHost(host)) return json({ error: "Private addresses are not allowed" }, 400);

  const log = async (status: "success" | "error", message: string, details: Record<string, unknown> = {}) => {
    await admin.from("integration_runs").insert({
      company_id: actor.company_id, integration_id: integ.id, action, status, message, details, created_by: actor.id,
    });
    await admin.from("integrations").update({ last_sync_at: new Date().toISOString(), last_status: status, last_message: message.slice(0, 500) })
      .eq("id", integ.id);
  };

  try {
    // ---------- data
    const loadEmployees = async () => {
      const { data } = await admin.from("employees")
        .select("id, employee_code, full_name, job_title, phone, hire_date, is_active, branch_id, branches(name)")
        .eq("company_id", actor.company_id).order("full_name");
      return data || [];
    };
    const loadPayroll = async () => {
      const year = Number(payload?.year), month = Number(payload?.month);
      if (!year || !month || month < 1 || month > 12) throw new Error("Choose the payroll month.");
      const { data: run } = await admin.from("payroll_runs").select("id, status, period_year, period_month")
        .eq("company_id", actor.company_id).eq("period_year", year).eq("period_month", month).maybeSingle();
      if (!run) throw new Error("Save the payroll run for this month first.");
      const { data: items } = await admin.from("payroll_items")
        .select("employee_id, base_salary, total_bonuses, total_penalties, total_deductions, net_salary, overtime_amount, target_bonus, advance_deduction, employees(employee_code, full_name)")
        .eq("payroll_run_id", run.id);
      return { run, items: items || [] };
    };

    let message = "";
    let details: Record<string, unknown> = {};

    if (integ.provider === "webhook") {
      let body: Record<string, unknown> = { event: "test", sent_at: new Date().toISOString(), company_id: actor.company_id };
      if (action === "sync_employees") body = { ...body, event: "employees.sync", employees: await loadEmployees() };
      if (action === "push_payroll") body = { ...body, event: "payroll.run", ...(await loadPayroll()) };
      const text = JSON.stringify(body);
      const res = await fetchWithTimeout(integ.base_url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-SpaceHR-Event": String(body.event), "X-SpaceHR-Signature": await hmac(integ.secret || "", text) },
        body: text,
      });
      if (!res.ok) throw new Error(`The system answered HTTP ${res.status}`);
      message = action === "test" ? "Connection OK" : action === "sync_employees"
        ? `Sent ${(body.employees as unknown[]).length} employees` : `Sent payroll (${(body.items as unknown[]).length} employees)`;
    } else {
      const odoo = new Odoo(integ.base_url, integ.odoo_database || "", integ.username || "", integ.secret || "");
      await odoo.login();

      if (action === "test") {
        const version = await fetchWithTimeout(`${integ.base_url}/jsonrpc`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", method: "call", params: { service: "common", method: "version", args: [] }, id: 1 }),
        }).then((r) => r.json()).catch(() => null);
        message = `Connected to Odoo ${version?.result?.server_version || ""}`.trim();
      }

      if (action === "sync_employees") {
        const emps = await loadEmployees();
        let created = 0, updated = 0;
        for (const e of emps) {
          const vals: Record<string, unknown> = {
            name: e.full_name, job_title: e.job_title || false, mobile_phone: e.phone || false,
            barcode: e.employee_code, active: e.is_active,
          };
          const found = await odoo.exec("hr.employee", "search", [[["barcode", "=", e.employee_code]]], { context: { active_test: false }, limit: 1 });
          if (found?.length) {
            await odoo.exec("hr.employee", "write", [found, vals]);
            updated++;
          } else if (e.is_active) {
            await odoo.exec("hr.employee", "create", [vals]);
            created++;
          }
        }
        message = `Employees: ${created} created, ${updated} updated`;
        details = { created, updated };
      }

      if (action === "push_payroll") {
        const s = (integ.settings || {}) as Record<string, string>;
        if (!s.journal_id || !s.expense_account || !s.payable_account) {
          throw new Error("Set the Odoo journal ID, salary expense account and salaries payable account first.");
        }
        const { run, items } = await loadPayroll();
        const accountId = async (code: string) => {
          const ids = await odoo.exec("account.account", "search", [[["code", "=", code]]], { limit: 1 });
          if (!ids?.length) throw new Error(`Account ${code} was not found in Odoo.`);
          return ids[0];
        };
        const expense = await accountId(s.expense_account);
        const payable = await accountId(s.payable_account);
        const label = `SPACE HR payroll ${run.period_month}/${run.period_year}`;
        const lines: unknown[] = [];
        let total = 0;
        for (const it of items as Array<Record<string, any>>) {
          const net = Math.round(Number(it.net_salary) * 100) / 100;
          if (net <= 0) continue;
          total += net;
          lines.push([0, 0, { account_id: expense, name: `${it.employees?.full_name || ""} (${it.employees?.employee_code || ""})`, debit: net, credit: 0 }]);
        }
        if (!lines.length) throw new Error("The payroll run has no amounts to post.");
        lines.push([0, 0, { account_id: payable, name: label, debit: 0, credit: Math.round(total * 100) / 100 }]);
        const lastDay = new Date(run.period_year, run.period_month, 0).getDate();
        const moveId = await odoo.exec("account.move", "create", [{
          move_type: "entry", journal_id: Number(s.journal_id), ref: label,
          date: `${run.period_year}-${String(run.period_month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`,
          line_ids: lines,
        }]);
        message = `Draft journal entry #${moveId} created in Odoo (${total.toFixed(2)})`;
        details = { move_id: moveId, total };
      }
    }

    await log("success", message, details);
    return json({ ok: true, message, details });
  } catch (err) {
    const msg = err instanceof Error ? (err.name === "AbortError" ? "The system did not answer in time." : err.message) : "Sync failed";
    await log("error", msg);
    return json({ ok: false, error: msg }, 200);
  }
});
