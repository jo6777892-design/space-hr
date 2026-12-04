// password-reset: reliable "forgot password" for SPACE HR.
//
// mode "self"  (no sign-in): someone types their email on the login page. A one-time recovery
//   link that opens the app's "set a new password" screen is emailed through Resend when it is
//   configured. The answer never says whether the email exists. Throttled to 3 requests / hour
//   per address. Without Resend the caller falls back to Supabase's own email.
// mode "admin" (signed in): the company owner (hr) creates a reset link for one of their
//   employees, or the platform owner for a company owner, to share by WhatsApp when email does
//   not arrive. Every link is written to the audit log.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const allowedAppUrls = () => {
  const list = ["https://jo6777892-design.github.io/space-hr/", "http://localhost:5173/"];
  const extra = Deno.env.get("APP_URL");
  if (extra) list.push(extra.endsWith("/") ? extra : `${extra}/`);
  return list;
};

const sha256 = async (text: string) => {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

    const payload = await req.json().catch(() => ({}));
    const mode = payload?.mode === "admin" ? "admin" : "self";
    const allowed = allowedAppUrls();
    const appUrl = allowed.includes(payload?.app_url) ? payload.app_url : allowed[0];

    const makeLink = async (email: string) => {
      const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email, options: { redirectTo: appUrl } });
      const hashed = data?.properties?.hashed_token;
      if (error || !hashed) return null;
      return `${appUrl}?token_hash=${encodeURIComponent(hashed)}&type=recovery`;
    };

    if (mode === "self") {
      const email = String(payload?.email || "").trim().toLowerCase();
      if (!EMAIL_RE.test(email) || email.length > 200) return json({ error: "Invalid email" }, 400);

      const resendKey = Deno.env.get("RESEND_API_KEY");
      const mailFrom = Deno.env.get("MAIL_FROM");
      if (!resendKey || !mailFrom) return json({ ok: true, fallback: true });

      const hash = await sha256(email);
      const since = new Date(Date.now() - 3600_000).toISOString();
      const { count } = await admin.from("password_reset_requests").select("id", { count: "exact", head: true })
        .eq("email_hash", hash).gte("created_at", since);
      if ((count ?? 0) >= 3) return json({ ok: true }); // silently throttled
      await admin.from("password_reset_requests").insert({ email_hash: hash });

      const link = await makeLink(email);
      if (link) {
        const res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            from: mailFrom,
            to: [email],
            subject: "إعادة تعيين كلمة المرور - SPACE HR",
            html: `<div dir="rtl" style="font-family:Arial,sans-serif;line-height:1.8">
              <h2>إعادة تعيين كلمة المرور</h2>
              <p>اضغط على الزر لتعيين كلمة مرور جديدة لحسابك على SPACE HR. الرابط صالح لمرة واحدة ولمدة محدودة.</p>
              <p><a href="${link}" style="background:#4f46e5;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">تعيين كلمة مرور جديدة</a></p>
              <p style="color:#888">إذا لم تطلب ذلك، تجاهل هذه الرسالة.</p></div>`,
            text: `لتعيين كلمة مرور جديدة افتح الرابط: ${link}`,
          }),
        });
        if (!res.ok) console.error("Resend error:", await res.text());
      }
      return json({ ok: true });
    }

    // ---------------- admin mode
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Unauthorized" }, 401);
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData } = await userClient.auth.getUser();
    if (!authData?.user) return json({ error: "Unauthorized" }, 401);

    const profileId = String(payload?.profile_id || "");
    if (!UUID_RE.test(profileId) || profileId === authData.user.id) return json({ error: "Invalid request" }, 400);

    const { data: actor } = await admin.from("profiles").select("id, company_id, role").eq("id", authData.user.id).maybeSingle();
    const { data: target } = await admin.from("profiles").select("id, company_id, role, email, full_name").eq("id", profileId).maybeSingle();
    if (!actor || !target) return json({ error: "Not found" }, 404);

    const companyOwnerForStaff = actor.role === "hr" && actor.company_id === target.company_id &&
      ["employee", "cashier", "manager", "accountant"].includes(target.role);
    const platformOwnerForCompanyOwner = actor.role === "owner" && target.role === "hr";
    if (!companyOwnerForStaff && !platformOwnerForCompanyOwner) return json({ error: "Not allowed" }, 403);

    const link = await makeLink(target.email);
    if (!link) return json({ error: "Could not create the link" }, 500);

    await admin.from("audit_logs").insert({
      company_id: target.company_id, actor_profile_id: actor.id, actor_role: actor.role,
      action: "password_reset_link_created", entity_type: "profile", entity_id: target.id,
      metadata: { target_role: target.role },
    });
    return json({ ok: true, link, name: target.full_name });
  } catch (error) {
    console.error("password-reset error:", error);
    return json({ error: "Unexpected error" }, 500);
  }
});
