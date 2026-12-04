// Web Push sender.
//  - Database trigger mode: header x-push-secret + { notification_id } → push that notification to
//    every phone the recipient enabled.
//  - User mode (signed-in JWT): { action: "init" } → make sure VAPID keys exist, return the public key;
//    { action: "test" } → send a test push to the caller's own phones.
// VAPID keys are generated here on first use and stored in Supabase Vault via service-role RPCs.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const APP_URL = Deno.env.get("APP_URL") || "https://jo6777892-design.github.io/space-hr/";

const safeEqual = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  try {
    const { data: cfgData, error: cfgError } = await admin.rpc("push_get_config");
    if (cfgError) throw cfgError;
    let cfg = cfgData as { public_key: string | null; private_key: string | null; hook_secret: string | null };

    const ensureKeys = async () => {
      if (cfg.public_key && cfg.private_key) return;
      const keys = webpush.generateVAPIDKeys();
      const { error } = await admin.rpc("push_store_vapid", { p_public: keys.publicKey, p_private: keys.privateKey });
      if (error) throw error;
      const { data } = await admin.rpc("push_get_config");
      cfg = data as typeof cfg;
    };

    const sendTo = async (profileId: string, payload: Record<string, unknown>) => {
      await ensureKeys();
      webpush.setVapidDetails(APP_URL, cfg.public_key!, cfg.private_key!);
      const { data: subs } = await admin.from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("profile_id", profileId);
      let sent = 0;
      for (const s of subs || []) {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            JSON.stringify(payload),
            { TTL: 60 * 60 * 24, urgency: "high" },
          );
          sent++;
          await admin.from("push_subscriptions").update({ last_used_at: new Date().toISOString() }).eq("id", s.id);
        } catch (err) {
          const code = (err as { statusCode?: number }).statusCode;
          if (code === 404 || code === 410) await admin.from("push_subscriptions").delete().eq("id", s.id);
          else console.error("push failed", code, (err as Error).message);
        }
      }
      return { subscriptions: subs?.length || 0, sent };
    };

    // ---- trigger mode
    const hook = req.headers.get("x-push-secret");
    if (hook) {
      if (!cfg.hook_secret || !safeEqual(hook, cfg.hook_secret)) return json({ error: "Forbidden" }, 403);
      const { notification_id } = await req.json();
      if (typeof notification_id !== "string") return json({ error: "Invalid request" }, 400);
      const { data: n } = await admin.from("notifications")
        .select("id, recipient_profile_id, title, body").eq("id", notification_id).maybeSingle();
      if (!n) return json({ error: "Not found" }, 404);
      const result = await sendTo(n.recipient_profile_id, { title: n.title, body: n.body, tag: n.id, url: APP_URL });
      return json({ ok: true, ...result });
    }

    // ---- user mode
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing authorization" }, 401);
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: auth, error: authError } = await userClient.auth.getUser();
    if (authError || !auth.user) return json({ error: "Unauthorized" }, 401);

    const { action } = await req.json().catch(() => ({ action: "init" }));
    if (action === "init") {
      await ensureKeys();
      return json({ ok: true, public_key: cfg.public_key });
    }
    if (action === "test") {
      const result = await sendTo(auth.user.id, {
        title: "SPACE HR ✔",
        body: "الإشعارات شغالة على الجهاز ده.",
        tag: "test",
        url: APP_URL,
      });
      return json({ ok: true, ...result });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (error) {
    console.error("send-push error:", error);
    return json({ error: "Push error" }, 500);
  }
});
