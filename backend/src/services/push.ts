import webpush from 'web-push';
import { env } from '../config/env.js';
import { getSupabaseServer } from '../lib/supabase.js';

function getVapidConfig() {
  return {
    publicKey: env.vapidPublicKey,
    privateKey: env.vapidPrivateKey,
    subject: env.vapidSubject,
  };
}

function initWebPush(): typeof webpush | null {
  const { publicKey, privateKey, subject } = getVapidConfig();
  if (!publicKey || !privateKey) {
    console.warn('Skipping push: VAPID keys missing.');
    return null;
  }
  webpush.setVapidDetails(subject, publicKey, privateKey);
  return webpush;
}

async function dispatchPushToSubscriber(
  wp: typeof webpush,
  supabase: any,
  sub: { id?: string; endpoint: string; p256dh: string; auth: string },
  payload: string,
  options?: webpush.RequestOptions
) {
  try {
    await wp.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      payload,
      options
    );
  } catch (err: any) {
    if ([400, 401, 403, 404, 410].includes(err?.statusCode)) {
      const q = sub.id
        ? supabase.from('push_subscriptions').delete().eq('id', sub.id)
        : supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
      await q;
    }
  }
}

export function getVapidPublicKey(): string {
  return getVapidConfig().publicKey;
}

export async function subscribeCustomerPush(orderId: string, subscription: any): Promise<{ success: boolean; error?: string }> {
  const supabase = getSupabaseServer();
  const { data: order } = await supabase.from('orders').select('status').eq('id', orderId).single();
  if (!order || order.status === 'canceled' || order.status === 'delivered') {
    return { success: false, error: 'Order is not active' };
  }

  const { endpoint, keys } = subscription || {};
  if (!endpoint || !keys?.p256dh || !keys?.auth) return { success: false };

  const { data: existing } = await supabase
    .from('push_subscriptions')
    .select('id')
    .eq('order_id', orderId)
    .eq('endpoint', endpoint)
    .maybeSingle();

  if (!existing) {
    const { count } = await supabase
      .from('push_subscriptions')
      .select('*', { count: 'exact', head: true })
      .eq('order_id', orderId);
    if ((count || 0) >= 5) return { success: false, error: 'Max subscriptions reached' };

    await supabase.from('push_subscriptions').insert({
      order_id: orderId,
      role: 'customer',
      endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
      user_agent: 'web',
    });
  }

  return { success: true };
}

export async function sendOrderPush(orderId: string, status: string, title?: string, body?: string) {
  try {
    const wp = initWebPush();
    if (!wp) return;
    const supabase = getSupabaseServer();

    const { data: subs } = await supabase.from('push_subscriptions').select('*').eq('order_id', orderId);
    if (!subs || subs.length === 0) return;

    const statusMessages: Record<string, string> = {
      received: 'We have received your order',
      preparing: 'Your food is being prepared',
      out_for_delivery: 'Your order is on the way',
      delivered: 'Order delivered — enjoy!',
      canceled: 'Your order has been canceled',
    };

    const payload = JSON.stringify({
      title: title || 'Amir Fast Food',
      body: body || statusMessages[status] || `Order update: ${status}`,
      tag: `order-${orderId}`,
      data: { url: `/orders/${orderId}`, orderId, status },
    });

    await Promise.allSettled(
      subs.map((sub: any) =>
        dispatchPushToSubscriber(wp, supabase, sub, payload, { urgency: 'high', TTL: 3600 })
      )
    );
  } catch (err) {
    console.error('sendOrderPush error:', err);
  }
}

export async function subscribeAdminPush(subscription: any): Promise<{ success: boolean; error?: string }> {
  const { endpoint, keys } = subscription || {};
  if (!endpoint || !keys?.p256dh || !keys?.auth) return { success: false };
  const supabase = getSupabaseServer();

  const { error } = await supabase.from('push_subscriptions').upsert(
    {
      role: 'admin',
      endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
      user_agent: 'admin-pwa',
    },
    { onConflict: 'endpoint' }
  );

  if (error) return { success: false, error: error.message };
  return { success: true };
}

export async function sendAdminOrderPush(orderId: string, summary: string) {
  try {
    const wp = initWebPush();
    if (!wp) return;
    const supabase = getSupabaseServer();

    const { data: subs } = await supabase.from('push_subscriptions').select('*').eq('role', 'admin');
    if (!subs || subs.length === 0) return;

    const payload = JSON.stringify({
      title: 'New Order Received!',
      body: summary,
      tag: `admin-order-${orderId}`,
      data: { url: '/admin/kitchen', orderId, status: 'received' },
    });

    await Promise.allSettled(
      subs.map((sub: any) =>
        dispatchPushToSubscriber(wp, supabase, sub, payload, { urgency: 'high', TTL: 3600 })
      )
    );
  } catch (err) {
    console.error('sendAdminOrderPush error:', err);
  }
}
