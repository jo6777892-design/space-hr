// send-invite: turns a company invitation into a real, working account.
//
// Called by HR (for employees of their own company) or by the platform owner (for a newly
// approved company's first admin). It:
//   1. Verifies the caller is allowed to act on this invitation.
//   2. Creates the Auth user (if missing) and generates a one-time activation link that opens
//      the app's "set your password" screen. The invitation is claimed automatically on first
//      sign-in (claim_my_invitation), which creates/links the profile and employee record.
//   3. Emails the link when Resend is configured, and always returns it to the caller so HR can
//      share it directly (WhatsApp / copy) even without an email provider.
//
// Security: a link is never generated for an account that is already active, so HR can never
// obtain a sign-in link for someone else's existing account. Links only point at allow-listed
// app URLs.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char] || char);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const allowedAppUrls = () => {
  const list = [
    "https://jo6777892-design.github.io/space-hr/",
    "http://localhost:5173/",
  ];
  const extra = Deno.env.get("APP_URL");
  if (extra) list.push(extra.endsWith("/") ? extra : `${extra}/`);
  return list;
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing authorization" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !anonKey || !serviceKey) return json({ error: "Server configuration is incomplete" }, 500);

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: authData, error: authError } = await userClient.auth.getUser();
    if (authError || !authData.user) return json({ error: "Unauthorized" }, 401);

    const payload = await req.json().catch(() => ({}));
    const invitationId = typeof payload?.invitation_id === "string" ? payload.invitation_id : null;
    const employeeId = typeof payload?.employee_id === "string" ? payload.employee_id : null;
    const requestedAppUrl = typeof payload?.app_url === "string" ? payload.app_url : "";
    if ((!invitationId || !UUID_RE.test(invitationId)) && (!employeeId || !UUID_RE.test(employeeId))) {
      return json({ error: "Invalid request" }, 400);
    }

    const allowed = allowedAppUrls();
    const appUrl = allowed.includes(requestedAppUrl) ? requestedAppUrl : allowed[0];

    // Caller identity (through RLS: they can only read their own profile).
    const { data: actor } = await userClient.from("profiles")
      .select("id, company_id, role, full_name").eq("id", authData.user.id).maybeSingle();
    if (!actor) return json({ error: "Profile not found" }, 403);
    const { data: isOwner } = await userClient.rpc("is_platform_owner");

    // Load the invitation with the service role, then authorize explicitly.
    let invQuery = admin.from("company_invitations")
      .select("id, company_id, email, full_name, role, accepted_at, employee_id")
      .order("created_at", { ascending: false }).limit(1);
    invQuery = invitationId ? invQuery.eq("id", invitationId) : invQuery.eq("employee_id", employeeId!);
    const { data: invRows, error: invError } = await invQuery;
    const inv = invRows?.[0];
    if (invError || !inv) return json({ error: "Invitation not found" }, 404);

    const isCompanyHr = actor.role === "hr" && actor.company_id === inv.company_id && inv.role !== "hr";
    if (!isCompanyHr && isOwner !== true) return json({ error: "Not allowed" }, 403);

    if (inv.accepted_at) {
      return json({ ok: true, status: "already_active", message: "الحساب مفعّل بالفعل. يستطيع الموظف تسجيل الدخول مباشرة." });
    }

    const { data: statusRows, error: statusError } = await admin.rpc("admin_auth_user_status", { p_email: inv.email });
    if (statusError) {
      console.error("admin_auth_user_status failed:", statusError.message);
      return json({ error: "Could not check account status" }, 500);
    }
    const existing = Array.isArray(statusRows) ? statusRows[0] : null;

    if (existing && (existing.confirmed || existing.has_profile)) {
      // Account already exists and is active: never hand out a sign-in link for it.
      // The invitation is claimed automatically the next time that person signs in.
      return json({
        ok: true,
        status: "existing_account",
        message: "يوجد حساب مفعّل بهذا البريد. اطلب من الموظف تسجيل الدخول بحسابه، وسيتم ربطه بالشركة تلقائيًا.",
      });
    }

    const linkType = existing ? "magiclink" : "invite";
    const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
      type: linkType,
      email: inv.email,
      options: { redirectTo: appUrl, data: { full_name: inv.full_name } },
    });
    const hashed = linkData?.properties?.hashed_token;
    if (linkError || !hashed) {
      console.error("generateLink failed:", linkError?.message);
      return json({ error: "Could not create the activation link" }, 500);
    }

    const activationLink = `${appUrl}?token_hash=${encodeURIComponent(hashed)}&type=${linkType}`;

    // Optional email delivery.
    let emailSent = false;
    const resendKey = Deno.env.get("RESEND_API_KEY");
    const mailFrom = Deno.env.get("MAIL_FROM");
    if (resendKey && mailFrom) {
      const { data: company } = await admin.from("companies").select("name").eq("id", inv.company_id).maybeSingle();
      const companyName = escapeHtml(company?.name || "SPACE HR");
      const name = escapeHtml(inv.full_name || "");
      const html = `<div dir="rtl" style="font-family:Arial,sans-serif;line-height:1.8">
        <h2>مرحبًا ${name}</h2>
        <p>تمت إضافتك إلى ${companyName} على منصة SPACE HR.</p>
        <p>اضغط على الزر لتفعيل حسابك وتعيين كلمة المرور (الرابط صالح لمدة محدودة ولمرة واحدة):</p>
        <p><a href="${activationLink}" style="background:#4f46e5;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">تفعيل الحساب</a></p>
      </div>`;
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { "Authorization": `Bearer ${resendKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: mailFrom,
          to: [inv.email],
          subject: "تفعيل حسابك على SPACE HR",
          html,
          text: `تمت إضافتك إلى ${company?.name || "SPACE HR"}. فعّل حسابك من هذا الرابط: ${activationLink}`,
        }),
      });
      emailSent = res.ok;
      if (!res.ok) console.error("Resend error:", await res.text());
    }

    return json({
      ok: true,
      status: "link_created",
      email: inv.email,
      email_sent: emailSent,
      activation_link: activationLink,
    });
  } catch (error) {
    console.error("send-invite error:", error);
    return json({ error: "Unexpected error" }, 500);
  }
});
