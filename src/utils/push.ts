import { supabase } from '../../supabase';

export type PushState = 'unsupported' | 'denied' | 'off' | 'on' | 'ios-needs-install';

const urlBase64ToUint8Array = (base64: string) => {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
};

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

const registration = async () => {
  if (!('serviceWorker' in navigator)) return null;
  const existing = await navigator.serviceWorker.getRegistration();
  if (existing) return existing;
  try {
    return await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
  } catch {
    return null;
  }
};

export async function getPushState(): Promise<PushState> {
  if (isIos() && !isStandalone()) return 'ios-needs-install';
  if (!('Notification' in window) || !('PushManager' in window) || !('serviceWorker' in navigator)) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

async function publicKey(): Promise<string | null> {
  const { data } = await supabase.rpc('push_public_key');
  if (data) return data as string;
  const { data: init } = await supabase.functions.invoke('send-push', { body: { action: 'init' } });
  return (init as { public_key?: string } | null)?.public_key || null;
}

async function save(sub: PushSubscription, profileId: string, companyId: string | null) {
  const j = sub.toJSON();
  return supabase.from('push_subscriptions').insert({
    profile_id: profileId,
    company_id: companyId,
    endpoint: sub.endpoint,
    p256dh: j.keys?.p256dh,
    auth: j.keys?.auth,
    user_agent: navigator.userAgent.slice(0, 200),
  });
}

/** Ask permission, subscribe this browser, and store the subscription for the signed-in user. */
export async function enablePush(profileId: string, companyId: string | null): Promise<PushState> {
  const state = await getPushState();
  if (state === 'unsupported' || state === 'denied' || state === 'ios-needs-install') return state;
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';
  const reg = await registration();
  if (!reg) return 'unsupported';
  await navigator.serviceWorker.ready;
  const key = await publicKey();
  if (!key) throw new Error('Push is not configured on the server.');

  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) });

  let { error } = await save(sub, profileId, companyId);
  if (error && /duplicate|unique/i.test(error.message)) {
    // This browser was registered for someone else (or already for us): start a fresh subscription.
    const { data: mine } = await supabase.from('push_subscriptions').select('id').eq('endpoint', sub.endpoint).maybeSingle();
    if (mine) return 'on';
    await sub.unsubscribe();
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) });
    ({ error } = await save(sub, profileId, companyId));
  }
  if (error) throw error;
  return 'on';
}

export async function disablePush(): Promise<void> {
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe();
}

export async function sendTestPush() {
  return supabase.functions.invoke('send-push', { body: { action: 'test' } });
}
