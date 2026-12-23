import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Headphones, Send, X, AlertCircle, RefreshCw, Phone, Trash2, CheckCircle2 } from 'lucide-react';
import {
  clearSupportChatFn,
  getSupportMessagesFn,
  getSupportStatusFn,
  sendSupportMessageFn,
  type SupportChatMessage,
} from '../../lib/backendApi';
import { SHOP_PHONE_DISPLAY, SHOP_PHONE_LOCAL } from '../../lib/shop';

const SESSION_KEY = 'amir_customer_support_session_id';
const HISTORY_KEY = 'amir_customer_support_messages_v2';
const LEGACY_HISTORY_KEY = 'amir_customer_support_messages_v1';
const SESSION_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

const WELCOME_MESSAGE: SupportChatMessage = {
  id: 'welcome',
  role: 'support',
  content: `Assalam-o-Alaikum! Welcome to Amir Fast Food Customer Support. Ask us about orders, payments, delivery, general questions, or any complaints and support issues. This is an automated support desk; for urgent direct assistance, please call ${SHOP_PHONE_LOCAL}.`,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const QUICK_TOPICS = [
  'I have a question about my order',
  'Payment verification help',
  'Delivery charges and areas',
  'I want to report an issue',
];

function getOrCreateSupportSessionId(): string {
  if (typeof window === 'undefined') return 'web-support-ssr';
  try {
    const persistent = window.localStorage.getItem(SESSION_KEY);
    if (persistent && SESSION_ID_RE.test(persistent)) {
      return persistent;
    }
    // Migrate existing tab session ID into localStorage so refreshes & new sessions retain continuity
    const legacy = window.sessionStorage.getItem(SESSION_KEY);
    if (legacy && SESSION_ID_RE.test(legacy)) {
      window.localStorage.setItem(SESSION_KEY, legacy);
      return legacy;
    }
    const randomPart =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
    const nextId = `cs_${randomPart.slice(0, 28)}`;
    window.localStorage.setItem(SESSION_KEY, nextId);
    return nextId;
  } catch {
    try {
      const existing = window.sessionStorage.getItem(SESSION_KEY);
      if (existing && SESSION_ID_RE.test(existing)) return existing;
      const fallback = `cs_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      window.sessionStorage.setItem(SESSION_KEY, fallback);
      return fallback;
    } catch {
      return `cs_${Date.now()}`;
    }
  }
}

function loadStoredMessages(sessionId: string): SupportChatMessage[] {
  if (typeof window === 'undefined') return [WELCOME_MESSAGE];
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        parsed.sessionId === sessionId &&
        Array.isArray(parsed.messages) &&
        parsed.messages.length > 0
      ) {
        return parsed.messages;
      }
    }
    // One-time migration from legacy sessionStorage key if present
    const legacyRaw = window.sessionStorage.getItem(LEGACY_HISTORY_KEY);
    if (legacyRaw) {
      const parsedLegacy = JSON.parse(legacyRaw);
      if (Array.isArray(parsedLegacy) && parsedLegacy.length > 0) {
        return parsedLegacy;
      }
    }
  } catch {
    /* ignore storage errors */
  }
  return [WELCOME_MESSAGE];
}

function saveStoredMessages(sessionId: string, messages: SupportChatMessage[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      HISTORY_KEY,
      JSON.stringify({ sessionId, messages: messages.slice(-60) })
    );
  } catch {
    /* ignore storage quota/privacy errors */
  }
}

function clearStoredMessages(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(HISTORY_KEY);
    window.sessionStorage.removeItem(LEGACY_HISTORY_KEY);
  } catch {
    /* ignore */
  }
}

export function CustomerSupportDrawer({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const [sessionId] = useState<string>(() => getOrCreateSupportSessionId());
  const [messages, setMessages] = useState<SupportChatMessage[]>(() => loadStoredMessages(sessionId));
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [serviceStatus, setServiceStatus] = useState<'checking' | 'available' | 'unavailable'>('checking');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const requestGenRef = useRef(0);
  const pendingPollTimerRef = useRef<number | null>(null);

  const hasConversationMessages = messages.some(m => m.id !== 'welcome');

  const stopPendingReplyPoll = useCallback(() => {
    if (pendingPollTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(pendingPollTimerRef.current);
      pendingPollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    saveStoredMessages(sessionId, messages);
  }, [sessionId, messages]);

  useEffect(() => {
    return () => {
      stopPendingReplyPoll();
    };
  }, [stopPendingReplyPoll]);

  const checkAvailabilityAndSync = useCallback(async () => {
    const gen = ++requestGenRef.current;
    setServiceStatus('checking');
    setErrorMessage(null);
    try {
      const status = await getSupportStatusFn();
      if (gen !== requestGenRef.current) return;
      if (!status?.available) {
        setServiceStatus('unavailable');
        return;
      }
      setServiceStatus('available');
      try {
        const synced = await getSupportMessagesFn(sessionId);
        if (gen !== requestGenRef.current) return;
        if (synced && synced.serviceAvailable === false) {
          setServiceStatus('unavailable');
          return;
        }
        if (synced?.serviceAvailable && synced.success && Array.isArray(synced.messages)) {
          if (synced.messages.length > 0) {
            setMessages([WELCOME_MESSAGE, ...synced.messages]);
          } else {
            // Conversation was resolved/cleared or has no messages yet
            setMessages([WELCOME_MESSAGE]);
          }
        }
      } catch (syncErr: any) {
        if (gen !== requestGenRef.current) return;
        // Surface clear offline fallback banner when upstream Chatwoot service returns 503
        if (syncErr?.status === 503 || syncErr?.statusCode === 503 || /unavailable|offline|503/i.test(String(syncErr?.message || ''))) {
          setServiceStatus('unavailable');
        }
      }
    } catch {
      if (gen !== requestGenRef.current) return;
      setServiceStatus('unavailable');
    }
  }, [sessionId]);

  useEffect(() => {
    if (!isOpen) {
      setConfirmClearOpen(false);
      stopPendingReplyPoll();
      return;
    }
    void checkAvailabilityAndSync();
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 100);
    return () => window.clearTimeout(timer);
  }, [isOpen, checkAvailabilityAndSync, stopPendingReplyPoll]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (confirmClearOpen) {
          setConfirmClearOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose, confirmClearOpen]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending, clearing, errorMessage, noticeMessage, successMessage, confirmClearOpen]);

  const schedulePendingReplyPoll = useCallback(
    (expectedGen: number, userMessageId: number, attempt: number) => {
      if (attempt >= 10 || typeof window === 'undefined') return;
      stopPendingReplyPoll();
      pendingPollTimerRef.current = window.setTimeout(async () => {
        if (expectedGen !== requestGenRef.current) return;
        try {
          const synced = await getSupportMessagesFn(sessionId);
          if (expectedGen !== requestGenRef.current) return;
          if (synced?.serviceAvailable && synced.success && Array.isArray(synced.messages) && synced.messages.length > 0) {
            setMessages([WELCOME_MESSAGE, ...synced.messages]);
            const hasNewerReply = synced.messages.some(
              m => m.role === 'support' && Number(m.id) > userMessageId
            );
            if (hasNewerReply) {
              setNoticeMessage(null);
              return;
            }
          }
        } catch {
          // Ignore transient poll error and retry within bounded attempts
        }
        schedulePendingReplyPoll(expectedGen, userMessageId, attempt + 1);
      }, 3000);
    },
    [sessionId, stopPendingReplyPoll]
  );

  const handleSend = async (rawText?: string) => {
    const text = (rawText ?? input).trim();
    if (!text || sending || clearing) return;

    stopPendingReplyPoll();
    const gen = ++requestGenRef.current;
    setConfirmClearOpen(false);
    setErrorMessage(null);
    setNoticeMessage(null);
    setSuccessMessage(null);
    if (rawText === undefined) setInput('');

    const optimisticId = `local-${Date.now()}`;
    const customerMsg: SupportChatMessage = {
      id: optimisticId,
      role: 'customer',
      content: text,
      createdAt: new Date().toISOString(),
    };
    setMessages(prev => [...prev, customerMsg]);
    setSending(true);

    try {
      const res = await sendSupportMessageFn({
        sessionId,
        message: text,
      });
      if (gen !== requestGenRef.current) return;

      if (!res.serviceAvailable) {
        setMessages(prev => prev.filter(m => m.id !== optimisticId));
        if (rawText === undefined) setInput(prev => prev || text);
        setServiceStatus('unavailable');
        setErrorMessage(
          res.error ||
            `Customer Support is currently unavailable. Please call ${SHOP_PHONE_DISPLAY} for direct help.`
        );
        return;
      }

      setServiceStatus('available');
      if (Array.isArray(res.messages) && res.messages.length > 0) {
        setMessages([WELCOME_MESSAGE, ...res.messages]);
      } else if (res.reply) {
        setMessages(prev => [
          ...prev,
          {
            id: String(res.replyMessageId || `reply-${Date.now()}`),
            role: 'support',
            content: res.reply!,
            createdAt: new Date().toISOString(),
          },
        ]);
      }

      if (res.pendingReply) {
        if (res.notice) setNoticeMessage(res.notice);
        if (res.userMessageId) {
          schedulePendingReplyPoll(gen, res.userMessageId, 0);
        }
      }
    } catch (err: any) {
      if (gen !== requestGenRef.current) return;
      setMessages(prev => prev.filter(m => m.id !== optimisticId));
      if (rawText === undefined) setInput(prev => prev || text);
      const msg =
        err?.message ||
        `Customer Support is temporarily unavailable. Please try again or call ${SHOP_PHONE_DISPLAY}.`;
      setErrorMessage(msg);
      if (String(msg).toLowerCase().includes('unavailable') || String(msg).toLowerCase().includes('fetch')) {
        setServiceStatus('unavailable');
      }
    } finally {
      if (gen === requestGenRef.current) {
        setSending(false);
      }
    }
  };

  const handleConfirmClear = async () => {
    if (clearing || sending) return;

    if (!hasConversationMessages) {
      setConfirmClearOpen(false);
      setSuccessMessage('Your support chat is already empty.');
      return;
    }

    stopPendingReplyPoll();
    const gen = ++requestGenRef.current;
    setClearing(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    setSuccessMessage(null);

    try {
      const res = await clearSupportChatFn(sessionId);
      if (gen !== requestGenRef.current) return;

      if (!res.serviceAvailable || !res.success) {
        setConfirmClearOpen(false);
        if (!res.serviceAvailable) setServiceStatus('unavailable');
        setErrorMessage(
          res.error ||
            `Could not clear the support chat right now. Please try again or call ${SHOP_PHONE_DISPLAY}.`
        );
        return;
      }

      clearStoredMessages();
      setMessages([WELCOME_MESSAGE]);
      setConfirmClearOpen(false);
      setServiceStatus('available');
      setSuccessMessage(
        res.message || 'Support chat cleared. You can start a new conversation anytime.'
      );
      inputRef.current?.focus();
    } catch (err: any) {
      if (gen !== requestGenRef.current) return;
      setConfirmClearOpen(false);
      setErrorMessage(
        err?.message ||
          `Could not clear the support chat right now. Please try again or call ${SHOP_PHONE_DISPLAY}.`
      );
    } finally {
      if (gen === requestGenRef.current) {
        setClearing(false);
      }
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex justify-end bg-black/50 backdrop-blur-xs animate-in fade-in"
      role="presentation"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="customer-support-heading"
        className="relative flex flex-col w-full max-w-md h-[100dvh] max-h-full bg-card text-card-foreground border-l border-border rounded-none sm:rounded-l-3xl shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <header className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-border bg-card shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 sm:h-10 sm:w-10 rounded-xl bg-primary/12 text-primary border border-primary/20 flex items-center justify-center shrink-0">
              <Headphones className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="customer-support-heading"
                className="font-display text-sm sm:text-base font-bold leading-tight truncate text-foreground"
              >
                Customer Support
              </h2>
              <p className="text-[11px] sm:text-xs text-muted-foreground truncate">
                Orders, payments &amp; delivery help
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setErrorMessage(null);
                setSuccessMessage(null);
                setConfirmClearOpen(prev => !prev);
              }}
              disabled={!hasConversationMessages || sending || clearing}
              title={hasConversationMessages ? 'Clear current support conversation' : 'No messages to clear'}
              aria-label="Clear Chat"
              className="inline-flex items-center gap-1.5 h-8 sm:h-9 px-2 sm:px-2.5 rounded-xl border border-border/70 bg-background/80 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-40 disabled:pointer-events-none"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Clear Chat</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Customer Support"
              className="inline-flex items-center justify-center h-9 w-9 rounded-xl text-muted-foreground hover:bg-accent hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Clear Chat Confirmation Bar */}
        {confirmClearOpen && (
          <div
            role="alertdialog"
            aria-label="Confirm clear support chat"
            className="mx-4 mt-3 p-3 rounded-xl border border-destructive/30 bg-destructive/5 text-xs space-y-2.5"
          >
            <p className="text-foreground leading-relaxed font-medium">
              Clear this support conversation? Your account, orders, and unrelated records will not be affected.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={clearing}
                onClick={() => setConfirmClearOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-border bg-background text-foreground font-medium hover:bg-accent transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={clearing}
                onClick={() => void handleConfirmClear()}
                className="px-3 py-1.5 rounded-lg bg-destructive text-destructive-foreground font-semibold hover:bg-destructive/90 transition-colors disabled:opacity-50"
              >
                {clearing ? 'Clearing...' : 'Confirm Clear'}
              </button>
            </div>
          </div>
        )}

        {/* Service Unavailable Banner */}
        {serviceStatus === 'unavailable' && (
          <div
            role="alert"
            className="mx-4 mt-3 p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs space-y-2"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold text-foreground">Customer Support Chat Temporarily Unavailable</p>
                <p className="text-muted-foreground leading-relaxed">
                  Our live support bridge is currently offline. For immediate assistance with orders, payments, delivery, or complaints, please call{' '}
                  <a href={`tel:${SHOP_PHONE_LOCAL}`} className="font-semibold text-primary underline">
                    {SHOP_PHONE_DISPLAY}
                  </a>
                  .
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void checkAvailabilityAndSync()}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry connection
            </button>
          </div>
        )}

        {/* Messages */}
        <div
          className="flex-1 overflow-y-auto px-4 py-4 space-y-3"
          aria-live="polite"
          aria-label="Customer Support message history"
        >
          {messages.map(msg => {
            const isCustomer = msg.role === 'customer';
            return (
              <div
                key={msg.id}
                className={`flex ${isCustomer ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                    isCustomer
                      ? 'bg-primary text-primary-foreground rounded-br-sm'
                      : 'bg-muted text-foreground border border-border/60 rounded-bl-sm'
                  }`}
                >
                  {msg.content}
                </div>
              </div>
            );
          })}

          {!hasConversationMessages && serviceStatus !== 'unavailable' && (
            <div className="pt-1 flex flex-wrap gap-2" aria-label="Quick support topics">
              {QUICK_TOPICS.map(topic => (
                <button
                  key={topic}
                  type="button"
                  disabled={sending || clearing}
                  onClick={() => void handleSend(topic)}
                  className="text-xs px-3 py-1.5 rounded-full border border-border bg-background hover:bg-accent text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
                >
                  {topic}
                </button>
              ))}
            </div>
          )}

          {sending && (
            <div className="flex justify-start" role="status" aria-label="Customer Support is typing">
              <div className="bg-muted border border-border/60 rounded-2xl rounded-bl-sm px-4 py-2.5 text-xs text-muted-foreground flex items-center gap-2">
                <span className="inline-flex gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-primary animate-bounce [animation-delay:-0.2s]" />
                  <span className="h-1.5 w-1.5 rounded-full bg-primary animate-bounce [animation-delay:-0.1s]" />
                  <span className="h-1.5 w-1.5 rounded-full bg-primary animate-bounce" />
                </span>
                <span>Customer Support is replying...</span>
              </div>
            </div>
          )}

          {successMessage && (
            <div
              role="status"
              className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-300 flex items-start gap-2"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{successMessage}</span>
            </div>
          )}

          {noticeMessage && (
            <div
              role="status"
              className="p-3 rounded-xl border border-border bg-muted/60 text-xs text-muted-foreground"
            >
              {noticeMessage}
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="p-3 rounded-xl border border-destructive/40 bg-destructive/10 text-xs text-destructive flex items-start gap-2"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div ref={endRef} />
        </div>

        {/* Direct Phone Footer Note + Input */}
        <div className="border-t border-border bg-card p-3 space-y-2">
          <form
            onSubmit={e => {
              e.preventDefault();
              void handleSend();
            }}
            className="flex items-center gap-2"
          >
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={e => setInput(e.target.value)}
              maxLength={1000}
              disabled={sending || clearing}
              placeholder="Ask about orders, payments, delivery, or complaints..."
              aria-label="Customer Support message input"
              className="flex-1 h-10 px-3.5 rounded-xl border border-input bg-background text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={sending || clearing || !input.trim()}
              aria-label="Send Customer Support message"
              className="inline-flex items-center justify-center h-10 px-4 rounded-xl bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span className="sr-only">Send</span>
            </button>
          </form>
          <div className="flex items-center justify-between text-[11px] text-muted-foreground px-1">
            <span>Automated support desk</span>
            <a
              href={`tel:${SHOP_PHONE_LOCAL}`}
              className="inline-flex items-center gap-1 hover:text-primary transition-colors"
            >
              <Phone className="h-3 w-3" aria-hidden="true" />
              {SHOP_PHONE_DISPLAY}
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
