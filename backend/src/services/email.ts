import { env, isBrevoConfigured, isGmailRestConfigured } from '../config/env.js';

export interface ReceiptOrderInfo {
  id: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  delivery_address: string;
  payment_method: string;
  delivery_fee: number;
  total_amount: number;
}

export interface ReceiptItemInfo {
  name?: string;
  quantity: number;
  price?: number;
  unit_price?: number;
  variants?: { name: string; price: number }[];
  selected_variants?: { name: string; price: number }[];
}

export function escapeHtml(str: unknown): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHeaderValue(raw: string): string {
  return String(raw || '').replace(/[\r\n]+/g, ' ').trim();
}

export function buildOrderReceiptEmailContent(
  order: ReceiptOrderInfo,
  items: ReceiptItemInfo[]
): { to: string; subject: string; html: string } {
  const shortId = order.id.slice(0, 8).toUpperCase();
  const subject = `Order Confirmed - #${shortId} (Amir Fast Food)`;

  const itemsHtml = items
    .map(i => {
      const itemName = escapeHtml(i.name || 'Item');
      const qty = Math.max(1, Number(i.quantity) || 1);
      const unitPrice = Number(i.unit_price ?? i.price ?? 0) || 0;
      const variants = Array.isArray(i.variants)
        ? i.variants
        : Array.isArray(i.selected_variants)
          ? i.selected_variants
          : [];
      const variantText =
        variants.length > 0
          ? `<br><small style="color:#64748b">${variants.map(v => escapeHtml(v.name)).join(', ')}</small>`
          : '';
      return `<tr>
        <td style="padding:8px;border-bottom:1px solid #e2e8f0">${itemName}${variantText}</td>
        <td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:center">${qty}</td>
        <td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right">Rs. ${Math.round(unitPrice * qty)}</td>
      </tr>`;
    })
    .join('');

  const subtotal = Math.max(0, Math.round(Number(order.total_amount || 0) - Number(order.delivery_fee || 0)));
  const deliveryFee = Math.round(Number(order.delivery_fee || 0));
  const totalAmount = Math.round(Number(order.total_amount || 0));

  const html = `<div style="font-family:sans-serif;max-width:600px;margin:0 auto;color:#0f172a">
    <h2 style="color:#ea580c;margin-bottom:4px">Amir Fast Food</h2>
    <p style="color:#64748b;margin-top:0">Receipt for Order #${escapeHtml(shortId)}</p>
    <p>Hi ${escapeHtml(order.customer_name)},</p>
    <p>Thank you for ordering with Amir Fast Food! Your order has been received and our team has your details.</p>
    <table style="width:100%;border-collapse:collapse;margin:16px 0">
      <thead>
        <tr style="background:#f8fafc">
          <th style="padding:8px;text-align:left;border-bottom:2px solid #cbd5e1">Item</th>
          <th style="padding:8px;text-align:center;border-bottom:2px solid #cbd5e1">Qty</th>
          <th style="padding:8px;text-align:right;border-bottom:2px solid #cbd5e1">Price</th>
        </tr>
      </thead>
      <tbody>${itemsHtml}</tbody>
    </table>
    <p><strong>Subtotal:</strong> Rs. ${subtotal}<br>
    <strong>Delivery &amp; Fees:</strong> Rs. ${deliveryFee}<br>
    <strong>Total Payable:</strong> Rs. ${totalAmount}<br>
    <strong>Payment Method:</strong> ${escapeHtml(order.payment_method.toUpperCase())}</p>
    <p><strong>Delivery Address:</strong> ${escapeHtml(order.delivery_address)}<br>
    <strong>Phone:</strong> ${escapeHtml(order.customer_phone)}</p>
    <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0">
    <p style="font-size:12px;color:#94a3b8">Need help? Call us directly at +92 301 4265785. Peco Road, Lahore.</p>
  </div>`;

  return {
    to: sanitizeHeaderValue(order.customer_email),
    subject: sanitizeHeaderValue(subject),
    html,
  };
}

/**
 * Builds an RFC 2822 raw MIME message encoded as base64url for Gmail REST API:
 * POST https://gmail.googleapis.com/gmail/v1/users/me/messages/send
 */
export function buildGmailMimePayload(params: {
  fromEmail: string;
  fromName: string;
  to: string;
  subject: string;
  html: string;
}): { raw: string; rfc2822: string } {
  const encodedSubject = `=?UTF-8?B?${Buffer.from(params.subject, 'utf8').toString('base64')}?=`;
  const lines = [
    `From: "${sanitizeHeaderValue(params.fromName).replace(/"/g, '')}" <${sanitizeHeaderValue(params.fromEmail)}>`,
    `To: ${sanitizeHeaderValue(params.to)}`,
    `Subject: ${encodedSubject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(params.html, 'utf8').toString('base64'),
  ];
  const rfc2822 = lines.join('\r\n');
  const raw = Buffer.from(rfc2822, 'utf8').toString('base64url');
  return { raw, rfc2822 };
}

export type EmailSendTransport = (params: {
  provider: 'gmail_rest' | 'brevo_https';
  to: string;
  subject: string;
  html: string;
}) => Promise<{ ok: boolean; id?: string; error?: string }>;

let _testEmailTransport: EmailSendTransport | null = null;

export function setEmailTransportForTesting(fn: EmailSendTransport | null): void {
  _testEmailTransport = fn;
}

async function fetchGmailAccessToken(): Promise<string> {
  const body = new URLSearchParams();
  body.set('client_id', env.gmailClientId);
  body.set('client_secret', env.gmailClientSecret);
  body.set('refresh_token', env.gmailRefreshToken);
  body.set('grant_type', 'refresh_token');

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(5000),
  });

  const data = (await res.json()) as { access_token?: string; error?: string; error_description?: string };
  if (!res.ok || !data?.access_token) {
    throw new Error(`Gmail OAuth2 token refresh failed: ${data?.error || res.status} ${data?.error_description || ''}`.trim());
  }
  return data.access_token;
}

async function sendViaGmailRest(to: string, subject: string, html: string): Promise<{ ok: boolean; id?: string; error?: string }> {
  if (_testEmailTransport) {
    return _testEmailTransport({ provider: 'gmail_rest', to, subject, html });
  }
  if (!isGmailRestConfigured()) {
    return { ok: false, error: 'Gmail REST OAuth2 credentials not configured.' };
  }

  const accessToken = await fetchGmailAccessToken();
  const { raw } = buildGmailMimePayload({
    fromEmail: env.gmailUser,
    fromName: env.gmailSenderName,
    to,
    subject,
    html,
  });

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw }),
    signal: AbortSignal.timeout(6000),
  });

  const payload = (await res.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
  if (!res.ok) {
    return { ok: false, error: payload?.error?.message || `Gmail API HTTP ${res.status}` };
  }
  return { ok: true, id: payload.id };
}

async function sendViaBrevoHttps(to: string, subject: string, html: string): Promise<{ ok: boolean; id?: string; error?: string }> {
  if (_testEmailTransport) {
    return _testEmailTransport({ provider: 'brevo_https', to, subject, html });
  }
  if (!isBrevoConfigured()) {
    return { ok: false, error: 'Brevo HTTPS credentials not configured.' };
  }

  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': env.brevoApiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      sender: {
        name: env.brevoSenderName,
        email: env.brevoSenderEmail,
      },
      to: [{ email: to }],
      subject,
      htmlContent: html,
    }),
    signal: AbortSignal.timeout(6000),
  });

  const payload = (await res.json().catch(() => ({}))) as { messageId?: string; message?: string };
  if (!res.ok) {
    return { ok: false, error: payload?.message || `Brevo API HTTP ${res.status}` };
  }
  return { ok: true, id: payload.messageId };
}

export async function sendEmailWithFallback(params: {
  to: string;
  subject: string;
  html: string;
}): Promise<{ sent: boolean; provider?: 'gmail_rest' | 'brevo_https'; messageId?: string; reason?: string }> {
  if (!params.to || !params.to.includes('@')) {
    return { sent: false, reason: 'No valid recipient email.' };
  }

  // Primary: Gmail REST API over HTTPS (works cleanly on Railway Free without SMTP port 465/587 blocks)
  if (_testEmailTransport || isGmailRestConfigured()) {
    try {
      const gmailRes = await sendViaGmailRest(params.to, params.subject, params.html);
      if (gmailRes.ok) {
        return { sent: true, provider: 'gmail_rest', messageId: gmailRes.id };
      }
      console.warn('[Email] Gmail REST failed, evaluating fallback:', gmailRes.error);
    } catch (err) {
      console.warn('[Email] Gmail REST threw, evaluating fallback:', err instanceof Error ? err.message : err);
    }
  }

  // Fallback: Brevo Free Transactional HTTPS API (conditional on BREVO_API_KEY)
  if (_testEmailTransport || isBrevoConfigured()) {
    try {
      const brevoRes = await sendViaBrevoHttps(params.to, params.subject, params.html);
      if (brevoRes.ok) {
        return { sent: true, provider: 'brevo_https', messageId: brevoRes.id };
      }
      return { sent: false, reason: brevoRes.error };
    } catch (err) {
      return { sent: false, reason: err instanceof Error ? err.message : 'Brevo API failed' };
    }
  }

  return {
    sent: false,
    reason: 'Skipping email receipt: Gmail OAuth2 REST credentials and Brevo fallback credentials are not configured.',
  };
}

export async function sendOrderReceiptEmail(
  order: ReceiptOrderInfo,
  items: ReceiptItemInfo[]
): Promise<{ sent: boolean; provider?: string; messageId?: string; reason?: string }> {
  if (!order.customer_email || !order.customer_email.includes('@')) {
    return { sent: false, reason: 'No recipient email provided.' };
  }
  const { to, subject, html } = buildOrderReceiptEmailContent(order, items);
  const res = await sendEmailWithFallback({ to, subject, html });
  if (!res.sent) {
    console.warn(`[Email] Order #${order.id.slice(0, 8)} email not sent: ${res.reason}`);
  } else {
    console.info(`[Email] Order #${order.id.slice(0, 8)} receipt sent via ${res.provider} (${res.messageId || 'ok'})`);
  }
  return res;
}
