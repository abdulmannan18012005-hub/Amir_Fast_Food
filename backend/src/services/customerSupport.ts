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

export interface ClearSupportChatResult {
  success: boolean;
  serviceAvailable: boolean;
  cleared: boolean;
  alreadyEmpty?: boolean;
  clearedConversationIds?: number[];
  message?: string;
  error?: string;
}

export interface SupportHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

export type ChatwootFetchFn = <T = any>(
  apiPath: string,
  options?: { method?: string; body?: unknown; timeoutMs?: number }
) => Promise<T>;

const SESSION_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

let _testChatwootFetchOverride: ChatwootFetchFn | null = null;

export function setChatwootFetchForTesting(fn: ChatwootFetchFn | null): void {
  _testChatwootFetchOverride = fn;
  _cachedApiInboxId = null;
}

function isSupportBridgeConfigured(): boolean {
  return Boolean(_testChatwootFetchOverride || isChatwootApiConfigured());
}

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
  if (_testChatwootFetchOverride) {
    return _testChatwootFetchOverride<T>(apiPath, options);
  }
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
  try {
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
  } catch (err) {
    // Handle concurrent first-message contact creation race safely
    const raced = await findContactByIdentifier(identifier).catch(() => null);
    if (raced) return raced;
    throw err;
  }
}

async function findOpenConversations(contactId: number): Promise<number[]> {
  const inboxId = await resolveSupportInboxId();
  const data = await chatwootFetch<{ payload?: Array<{ id?: number; status?: string; inbox_id?: number }> }>(
    `/contacts/${contactId}/conversations`
  );
  const list = Array.isArray(data?.payload) ? data.payload : [];
  return list
    .filter(
      c =>
        Number(c?.inbox_id) === inboxId &&
        Number(c?.id) > 0 &&
        (c?.status === 'open' || c?.status === 'pending' || c?.status === 'snoozed')
    )
    .sort((a, b) => Number(b.id) - Number(a.id))
    .map(c => Number(c.id));
}

async function findOpenConversation(contactId: number): Promise<number | null> {
  const openIds = await findOpenConversations(contactId);
  return openIds.length > 0 ? openIds[0] : null;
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

  const deduped = new Map<string, { msg: SupportChatMessage; sortTs: number; sortId: number }>();

  for (const m of list) {
    if (!m || m.private === true) continue;
    const content = String(m.content || '').trim();
    if (!content || content.startsWith('[Outbox:')) continue;
    const mt = m.message_type;
    const isIncoming = mt === 0 || mt === 'incoming';
    const isOutgoing = mt === 1 || mt === 'outgoing';
    if (!isIncoming && !isOutgoing) continue;

    const id = String(m.id ?? '').trim();
    if (!id) continue;

    let sortTs = 0;
    let tsIso: string;
    if (typeof m.created_at === 'number' && Number.isFinite(m.created_at)) {
      sortTs = m.created_at > 1e12 ? m.created_at : m.created_at * 1000;
      tsIso = new Date(sortTs).toISOString();
    } else if (typeof m.created_at === 'string' && m.created_at.trim()) {
      const parsed = Date.parse(m.created_at);
      sortTs = Number.isFinite(parsed) ? parsed : 0;
      tsIso = Number.isFinite(parsed) ? new Date(parsed).toISOString() : m.created_at;
    } else {
      tsIso = new Date().toISOString();
    }

    const numericId = Number(m.id);
    deduped.set(id, {
      msg: {
        id,
        role: isIncoming ? 'customer' : 'support',
        content,
        createdAt: tsIso,
      },
      sortTs,
      sortId: Number.isFinite(numericId) ? numericId : 0,
    });
  }

  return Array.from(deduped.values())
    .sort((a, b) => {
      if (a.sortTs !== b.sortTs) return a.sortTs - b.sortTs;
      return a.sortId - b.sortId;
    })
    .map(entry => entry.msg);
}

async function sleep(ms: number): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms));
}

export async function getCustomerSupportStatus(): Promise<{ available: boolean; phone: string }> {
  return {
    available: isSupportBridgeConfigured(),
    phone: SHOP_PHONE_LOCAL,
  };
}

export async function getCustomerSupportMessages(
  sessionIdRaw: string,
  clientIp?: string
): Promise<{
  success: boolean;
  serviceAvailable: boolean;
  messages: SupportChatMessage[];
}> {
  const sessionId = validateSessionId(sessionIdRaw);
  if (clientIp) {
    const allowed = await checkRateLimit(clientIp, 'customer_support_read', 60, 60);
    if (!allowed) {
      throw new UserFacingError('Too many support requests. Please wait a moment and try again.', 'rate_limited', 429);
    }
  }
  if (!isSupportBridgeConfigured()) {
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

/**
 * Resolves ONLY the currently open Chatwoot support conversation(s) owned by the verified sessionId.
 * Never deletes the Chatwoot contact, orders, profile, or any other customer's conversation.
 */
export async function clearCustomerSupportConversation(params: {
  sessionId: string;
  clientIp: string;
}): Promise<ClearSupportChatResult> {
  const sessionId = validateSessionId(params.sessionId);

  const allowed = await checkRateLimit(params.clientIp, 'customer_support_clear', 15, 60);
  if (!allowed) {
    throw new UserFacingError('Too many clear requests. Please wait a moment and try again.', 'rate_limited', 429);
  }

  if (!isSupportBridgeConfigured()) {
    return {
      success: false,
      serviceAvailable: false,
      cleared: false,
      error: `Customer Support is currently unavailable. Please try again shortly or call ${SHOP_PHONE_LOCAL}.`,
    };
  }

  try {
    const contactId = await findContactByIdentifier(buildContactIdentifier(sessionId));
    if (!contactId) {
      return {
        success: true,
        serviceAvailable: true,
        cleared: false,
        alreadyEmpty: true,
        clearedConversationIds: [],
        message: 'Your support chat is already empty.',
      };
    }

    const openConversationIds = await findOpenConversations(contactId);
    if (openConversationIds.length === 0) {
      return {
        success: true,
        serviceAvailable: true,
        cleared: false,
        alreadyEmpty: true,
        clearedConversationIds: [],
        message: 'Your support chat is already empty.',
      };
    }

    const clearedIds: number[] = [];
    for (const conversationId of openConversationIds) {
      await chatwootFetch<any>(`/conversations/${conversationId}/toggle_status`, {
        method: 'POST',
        body: { status: 'resolved' },
      });
      clearedIds.push(conversationId);
    }

    return {
      success: true,
      serviceAvailable: true,
      cleared: true,
      alreadyEmpty: false,
      clearedConversationIds: clearedIds,
      message: 'Support chat cleared. You can start a new conversation anytime.',
    };
  } catch (err) {
    console.warn('[CustomerSupport] Failed to clear conversation:', err instanceof Error ? err.message : 'unknown');
    return {
      success: false,
      serviceAvailable: false,
      cleared: false,
      error: `Could not clear the support chat right now. Please try again shortly or call ${SHOP_PHONE_LOCAL}.`,
    };
  }
}

/**
 * Backend-authoritative retrieval of recent public messages from a single Chatwoot conversation
 * for the automated Customer Support AI agent.
 * - Strictly scoped to configured Chatwoot account and the single requested conversationId.
 * - Excludes private notes, internal [Outbox:] escalations, system activity messages, and the
 *   current triggering customer message so it is never duplicated.
 * - Fails safely to empty history rather than crashing if Chatwoot is temporarily unreachable.
 */
export async function getSupportConversationHistoryForAI(params: {
  conversationId: unknown;
  accountId?: unknown;
  excludeMessageId?: unknown;
  currentMessage?: string;
}): Promise<{ history: SupportHistoryMessage[]; retrieved: boolean }> {
  const convId = Number.parseInt(String(params.conversationId ?? ''), 10);
  if (!Number.isSafeInteger(convId) || convId <= 0) {
    return { history: [], retrieved: false };
  }

  if (params.accountId !== undefined && params.accountId !== null && String(params.accountId).trim() !== '') {
    const providedAccountId = String(params.accountId).trim();
    if (providedAccountId !== String(env.chatwootAccountId).trim()) {
      console.warn('[CustomerSupport] Rejected history fetch for mismatched accountId.');
      return { history: [], retrieved: false };
    }
  }

  if (!isSupportBridgeConfigured()) {
    return { history: [], retrieved: false };
  }

  try {
    const raw = await chatwootFetch<any>(`/conversations/${convId}/messages`, {
      timeoutMs: 6000,
    });
    const publicMessages = mapPublicMessages(raw);
    const excludeIdStr = params.excludeMessageId ? String(params.excludeMessageId).trim() : '';

    let filtered = excludeIdStr
      ? publicMessages.filter(m => m.id !== excludeIdStr)
      : [...publicMessages];

    // If excludeMessageId was not provided or did not match, avoid duplicating the latest customer message
    const normalizedCurrent = String(params.currentMessage || '').trim();
    if (
      normalizedCurrent &&
      filtered.length > 0 &&
      filtered[filtered.length - 1].role === 'customer' &&
      filtered[filtered.length - 1].content.trim() === normalizedCurrent
    ) {
      filtered = filtered.slice(0, -1);
    }

    const history: SupportHistoryMessage[] = filtered.map(m => ({
      role: m.role === 'customer' ? 'user' : 'assistant',
      content: m.content,
    }));

    return { history, retrieved: true };
  } catch (err) {
    console.warn(
      '[CustomerSupport] Could not retrieve Chatwoot history for AI (continuing with current message):',
      err instanceof Error ? err.message : 'unreachable'
    );
    return { history: [], retrieved: false };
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

  if (!isSupportBridgeConfigured()) {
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

    // Poll Chatwoot briefly for the automated outgoing reply posted by n8n Workflow 2 -> Gemini -> Chatwoot.
    // Individual poll failures are tolerated because the customer's message is already persisted in Chatwoot.
    let reply: string | null = null;
    let replyMessageId: number | null = null;
    let latestMessages: SupportChatMessage[] = [];

    const maxAttempts = 18;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      await sleep(attempt === 0 ? 900 : 1000);
      try {
        const raw = await chatwootFetch<any>(`/conversations/${conversationId}/messages`, {
          timeoutMs: 6000,
        });
        latestMessages = mapPublicMessages(raw);
        const newerOutgoing = latestMessages.find(
          m => m.role === 'support' && Number(m.id) > userMessageId
        );
        if (newerOutgoing) {
          reply = newerOutgoing.content;
          replyMessageId = Number(newerOutgoing.id);
          break;
        }
      } catch {
        // Transient poll error; continue waiting for reply within budget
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
      notice: `Your message was recorded in Customer Support, and we are still waiting for an automated reply. Please wait a moment or call ${SHOP_PHONE_LOCAL} for immediate help.`,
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
