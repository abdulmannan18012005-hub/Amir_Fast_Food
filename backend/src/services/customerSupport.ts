import { env, isChatwootApiConfigured } from '../config/env.js';
import { UserFacingError } from '../lib/errors.js';
import { SHOP_PHONE_LOCAL } from '../lib/shop.js';
import { checkRateLimit } from './rateLimit.js';

export interface SupportChatMessage {
  id: string;
  role: 'customer' | 'support';
  content: string;
  createdAt: string;
}

export interface SendSupportMessageResult {
  success: boolean;
  serviceAvailable: boolean;
  conversationId?: number;
  userMessageId?: number;
  reply?: string | null;
  replyMessageId?: number | null;
  pendingReply?: boolean;
  notice?: string;
  messages?: SupportChatMessage[];
  error?: string;
}

const SESSION_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

function validateSessionId(raw: unknown): string {
  const sessionId = String(raw || '').trim();
  if (!SESSION_ID_RE.test(sessionId)) {
    throw new UserFacingError('Invalid support session identifier.', 'validation', 400);
  }
  return sessionId;
}

function buildContactIdentifier(sessionId: string): string {
  return `web-support:${sessionId}`;
}

async function chatwootFetch<T = any>(
  apiPath: string,
  options: { method?: string; body?: unknown; timeoutMs?: number } = {}
): Promise<T> {
  const baseUrl = env.chatwootApiBaseUrl;
  const token = env.chatwootApiAccessToken;
  const url = `${baseUrl}/api/v1/accounts/${encodeURIComponent(env.chatwootAccountId)}${apiPath}`;

  const res = await fetch(url, {
    method: options.method || 'GET',
    headers: {
      api_access_token: token,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    signal: AbortSignal.timeout(options.timeoutMs ?? 8000),
  });

  if (!res.ok) {
    throw new Error(`Chatwoot upstream HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

async function findContactByIdentifier(identifier: string): Promise<number | null> {
  const data = await chatwootFetch<{ payload?: Array<{ id?: number; identifier?: string }> }>(
    `/contacts/search?q=${encodeURIComponent(identifier)}`
  );
  const list = Array.isArray(data?.payload) ? data.payload : [];
  const exact = list.find(c => c?.identifier === identifier);
  return exact?.id ? Number(exact.id) : null;
}

let _cachedApiInboxId: number | null = null;

async function resolveSupportInboxId(): Promise<number> {
  const explicitSupportInbox = Number.parseInt(String(process.env.CHATWOOT_SUPPORT_INBOX_ID || ''), 10);
  if (Number.isFinite(explicitSupportInbox) && explicitSupportInbox > 0) {
    return explicitSupportInbox;
  }
  if (_cachedApiInboxId) return _cachedApiInboxId;

  try {
    const data = await chatwootFetch<{ payload?: Array<{ id?: number; channel_type?: string }> }>('/inboxes');
    const list = Array.isArray(data?.payload) ? data.payload : [];
    const apiInbox = list.find(i => i?.channel_type === 'Channel::Api' && Number(i?.id) > 0);
    if (apiInbox?.id) {
      _cachedApiInboxId = Number(apiInbox.id);
      return _cachedApiInboxId;
    }
  } catch {
    /* fall back to configured inbox id */
  }
  return env.chatwootInboxId;
}

async function findOrCreateContact(sessionId: string, customerName?: string): Promise<number> {
  const identifier = buildContactIdentifier(sessionId);
  const existing = await findContactByIdentifier(identifier);
  if (existing) return existing;

  const inboxId = await resolveSupportInboxId();
  const safeName = String(customerName || 'Website Customer').trim().slice(0, 60) || 'Website Customer';
  const created = await chatwootFetch<any>('/contacts', {
    method: 'POST',
    body: {
      inbox_id: inboxId,
      name: safeName,
      identifier,
    },
  });
  const id = created?.payload?.contact?.id || created?.payload?.id || created?.id;
  if (!id) {
    throw new Error('Chatwoot contact creation did not return an ID');
  }
  return Number(id);
}

async function findOpenConversation(contactId: number): Promise<number | null> {
  const inboxId = await resolveSupportInboxId();
  const data = await chatwootFetch<{ payload?: Array<{ id?: number; status?: string; inbox_id?: number }> }>(
    `/contacts/${contactId}/conversations`
  );
  const list = Array.isArray(data?.payload) ? data.payload : [];
  const openInInbox = list.find(
    c =>
      Number(c.inbox_id) === inboxId &&
      (c.status === 'open' || c.status === 'pending' || c.status === 'snoozed')
  );
  if (openInInbox?.id) return Number(openInInbox.id);
  const anyOpen = list.find(c => c.status === 'open' || c.status === 'pending');
  return anyOpen?.id ? Number(anyOpen.id) : null;
}

async function findOrCreateConversation(contactId: number, sessionId: string): Promise<number> {
  const existing = await findOpenConversation(contactId);
  if (existing) return existing;

  const inboxId = await resolveSupportInboxId();
  const created = await chatwootFetch<any>('/conversations', {
    method: 'POST',
    body: {
      source_id: buildContactIdentifier(sessionId),
      inbox_id: inboxId,
      contact_id: contactId,
      status: 'open',
      additional_attributes: {
        source: 'website-customer-support',
        session_id: sessionId,
      },
    },
  });
  const id = created?.id || created?.payload?.id;
  if (!id) {
    throw new Error('Chatwoot conversation creation did not return an ID');
  }
  return Number(id);
}

function mapPublicMessages(rawPayload: any): SupportChatMessage[] {
  const list = Array.isArray(rawPayload?.payload)
    ? rawPayload.payload
    : Array.isArray(rawPayload)
      ? rawPayload
      : [];

  return list
    .filter((m: any) => {
      if (!m || m.private === true) return false;
      const content = String(m.content || '').trim();
      if (!content || content.startsWith('[Outbox:')) return false;
      const mt = m.message_type;
      return mt === 0 || mt === 'incoming' || mt === 1 || mt === 'outgoing';
    })
    .map((m: any) => {
      const mt = m.message_type;
      const isIncoming = mt === 0 || mt === 'incoming';
      const ts =
        typeof m.created_at === 'number'
          ? new Date(m.created_at * 1000).toISOString()
          : typeof m.created_at === 'string'
            ? m.created_at
            : new Date().toISOString();
      return {
        id: String(m.id),
        role: isIncoming ? ('customer' as const) : ('support' as const),
        content: String(m.content || '').trim(),
        createdAt: ts,
      };
    });
}

async function sleep(ms: number): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms));
}

export async function getCustomerSupportStatus(): Promise<{ available: boolean; phone: string }> {
  return {
    available: isChatwootApiConfigured(),
    phone: SHOP_PHONE_LOCAL,
  };
}

export async function getCustomerSupportMessages(sessionIdRaw: string): Promise<{
  success: boolean;
  serviceAvailable: boolean;
  messages: SupportChatMessage[];
}> {
  const sessionId = validateSessionId(sessionIdRaw);
  if (!isChatwootApiConfigured()) {
    return { success: false, serviceAvailable: false, messages: [] };
  }

  try {
    const contactId = await findContactByIdentifier(buildContactIdentifier(sessionId));
    if (!contactId) {
      return { success: true, serviceAvailable: true, messages: [] };
    }
    const conversationId = await findOpenConversation(contactId);
    if (!conversationId) {
      return { success: true, serviceAvailable: true, messages: [] };
    }
    const raw = await chatwootFetch<any>(`/conversations/${conversationId}/messages`);
    return {
      success: true,
      serviceAvailable: true,
      messages: mapPublicMessages(raw),
    };
  } catch (err) {
    console.warn('[CustomerSupport] Failed to fetch messages:', err instanceof Error ? err.message : 'unreachable');
    return { success: false, serviceAvailable: false, messages: [] };
  }
}

export async function sendCustomerSupportMessage(params: {
  sessionId: string;
  message: string;
  customerName?: string;
  clientIp: string;
}): Promise<SendSupportMessageResult> {
  const sessionId = validateSessionId(params.sessionId);
  const message = String(params.message || '').trim();
  if (!message) {
    throw new UserFacingError('Please enter a message before sending.', 'validation', 400);
  }
  if (message.length > 1000) {
    throw new UserFacingError('Message is too long (maximum 1000 characters).', 'validation', 400);
  }

  const allowed = await checkRateLimit(params.clientIp, 'customer_support', 25, 60);
  if (!allowed) {
    throw new UserFacingError('Too many support messages. Please wait a moment and try again.', 'rate_limited', 429);
  }

  if (!isChatwootApiConfigured()) {
    return {
      success: false,
      serviceAvailable: false,
      error: `Customer Support chat is currently unavailable. Please call Amir Fast Food directly at ${SHOP_PHONE_LOCAL}.`,
    };
  }

  try {
    const contactId = await findOrCreateContact(sessionId, params.customerName);
    const conversationId = await findOrCreateConversation(contactId, sessionId);

    const posted = await chatwootFetch<any>(`/conversations/${conversationId}/messages`, {
      method: 'POST',
      body: {
        content: message,
        message_type: 'incoming',
        private: false,
      },
    });
    const userMessageId = Number(posted?.id || 0);

    // Poll Chatwoot briefly for the automated outgoing reply posted by n8n Workflow 2 -> Gemini -> Chatwoot
    let reply: string | null = null;
    let replyMessageId: number | null = null;
    let latestMessages: SupportChatMessage[] = [];

    const maxAttempts = 14;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      await sleep(attempt === 0 ? 900 : 800);
      const raw = await chatwootFetch<any>(`/conversations/${conversationId}/messages`);
      latestMessages = mapPublicMessages(raw);
      const newerOutgoing = latestMessages.find(
        m => m.role === 'support' && Number(m.id) > userMessageId
      );
      if (newerOutgoing) {
        reply = newerOutgoing.content;
        replyMessageId = Number(newerOutgoing.id);
        break;
      }
    }

    if (reply) {
      return {
        success: true,
        serviceAvailable: true,
        conversationId,
        userMessageId,
        reply,
        replyMessageId,
        pendingReply: false,
        messages: latestMessages,
      };
    }

    return {
      success: true,
      serviceAvailable: true,
      conversationId,
      userMessageId,
      reply: null,
      replyMessageId: null,
      pendingReply: true,
      notice: `Your message was recorded in Customer Support, but an automated reply is currently unavailable. For immediate help, please call ${SHOP_PHONE_LOCAL}.`,
      messages: latestMessages,
    };
  } catch (err) {
    console.warn('[CustomerSupport] Upstream Chatwoot bridge error:', err instanceof Error ? err.message : 'unknown');
    return {
      success: false,
      serviceAvailable: false,
      error: `Customer Support is temporarily unavailable right now. Please try again shortly or call Amir Fast Food at ${SHOP_PHONE_LOCAL}.`,
    };
  }
}
