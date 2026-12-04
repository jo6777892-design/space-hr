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

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing authorization" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !anonKey) return json({ error: "Server configuration is incomplete" }, 500);

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: authData, error: authError } = await userClient.auth.getUser();
    if (authError || !authData.user) return json({ error: "Unauthorized" }, 401);

    const payload = await req.json();
    const requestId = payload?.request_id;
    const event = payload?.event;
    if (typeof requestId !== "string" || !["submitted", "reviewed"].includes(event)) {
      return json({ error: "Invalid request" }, 400);
    }

    // Read records through the caller's authenticated session and RLS.
    // This avoids false "profile not found" failures from service-role key drift.
    const { data: actor, error: actorError } = await userClient.from("profiles")
      .select("id, company_id, role, full_name, email")
      .eq("id", authData.user.id).maybeSingle();
    if (actorError || !actor) {
      console.error("Actor profile lookup failed:", actorError?.message || "not found");
      return json({ error: "Profile not found or inaccessible" }, 403);
    }

    const { data: leave, error: leaveError } = await userClient.from("leave_requests")
      .select("id, company_id, employee_id, leave_type, start_date, end_date, days_count, status, reviewed_by")
      .eq("id", requestId).maybeSingle();
    if (leaveError || !leave || leave.company_id !== actor.company_id) {
      console.error("Leave lookup failed:", leaveError?.message || "not found");
      return json({ error: "Request not found" }, 404);
    }

    const { data: employee, error: employeeError } = await userClient.from("employees")
      .select("id, full_name, profile_id")
      .eq("id", leave.employee_id).maybeSingle();
    if (employeeError || !employee) {
      console.error("Employee lookup failed:", employeeError?.message || "not found");
      return json({ error: "Employee not found" }, 404);
    }

    const { data: company } = await userClient.from("companies")
      .select("name, hr_notification_email")
      .eq("id", leave.company_id).maybeSingle();

    let recipient = "";
    let title = "";
    let body = "";

    if (event === "submitted") {
      if (actor.role !== "employee" || employee.profile_id !== actor.id || leave.status !== "pending") {
        return json({ error: "Not allowed to notify this request" }, 403);
      }
      recipient = company?.hr_notification_email || "";
      title = "طلب إجازة جديد";
      body = `قام ${employee.full_name} بتقديم طلب ${leave.leave_type} من ${leave.start_date} إلى ${leave.end_date}.`;
    } else {
      if (!["hr", "manager"].includes(actor.role) || leave.reviewed_by !== actor.id || !employee.profile_id) {
        return json({ error: "Not allowed to notify this review" }, 403);
      }
      const { data: employeeProfile } = await userClient.from("profiles")
        .select("email").eq("id", employee.profile_id).maybeSingle();
      recipient = employeeProfile?.email || "";
      title = leave.status === "approved" ? "تمت الموافقة على طلب الإجازة" : "تم رفض طلب الإجازة";
      body = `تم تحديث طلب الإجازة الخاص بك إلى: ${leave.status === "approved" ? "مقبول" : "مرفوض"}.`;
    }

    // In-app notifications are best-effort and never prevent the leave request itself.
    let notificationSaved = false;
    if (serviceKey) {
      try {
        const admin = createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        if (event === "submitted") {
          const { data: hrProfiles, error: hrError } = await admin.from("profiles")
            .select("id").eq("company_id", leave.company_id).eq("role", "hr");
          if (!hrError && hrProfiles?.length) {
            const { error } = await admin.from("notifications").insert(hrProfiles.map((p: { id: string }) => ({
              company_id: leave.company_id,
              recipient_profile_id: p.id,
              title,
              body,
            })));
            notificationSaved = !error;
            if (error) console.error("HR notification insert failed:", error.message);
          }
        } else if (employee.profile_id) {
          const { error } = await admin.from("notifications").insert({
            company_id: leave.company_id,
            recipient_profile_id: employee.profile_id,
            title,
            body,
          });
          notificationSaved = !error;
          if (error) console.error("Employee notification insert failed:", error.message);
        }
      } catch (notificationError) {
        console.error("In-app notification error:", notificationError);
      }
    }

    const resendKey = Deno.env.get("RESEND_API_KEY");
    const mailFrom = Deno.env.get("MAIL_FROM");
    if (!recipient || !resendKey || !mailFrom) {
      return json({ ok: true, email_sent: false, notification_saved: notificationSaved, reason: "Email settings are not configured" });
    }

    const appUrl = Deno.env.get("APP_URL") || "";
    const safeTitle = escapeHtml(title);
    const safeBody = escapeHtml(body);
    const html = `<div style="font-family:Arial,sans-serif;line-height:1.7"><h2>${safeTitle}</h2><p>${safeBody}</p><p><a href="${appUrl}">فتح منصة SPACE HR</a></p></div>`;
    const emailResponse = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: mailFrom,
        to: [recipient],
        subject: title,
        html,
        text: `${body}\n\n${appUrl}`,
      }),
    });

    if (!emailResponse.ok) {
      const detail = await emailResponse.text();
      console.error("Resend error:", detail);
      return json({ ok: true, email_sent: false, notification_saved: notificationSaved, reason: "Email provider rejected the message" });
    }
    return json({ ok: true, email_sent: true, notification_saved: notificationSaved });
  } catch (error) {
    console.error("Unexpected leave notification error:", error);
    return json({ error: "Unexpected notification error" }, 500);
  }
});
