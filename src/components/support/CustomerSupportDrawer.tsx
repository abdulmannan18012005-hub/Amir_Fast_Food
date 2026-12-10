import React, { useEffect, useRef, useState } from 'react';
import { Headphones, Send, X, AlertCircle, RefreshCw, Phone } from 'lucide-react';
import {
  getSupportMessagesFn,
  getSupportStatusFn,
  sendSupportMessageFn,
  type SupportChatMessage,
} from '../../lib/backendApi';
import { SHOP_PHONE_DISPLAY, SHOP_PHONE_LOCAL } from '../../lib/shop';

const SESSION_KEY = 'amir_customer_support_session_id';
const HISTORY_KEY = 'amir_customer_support_messages_v1';

const WELCOME_MESSAGE: SupportChatMessage = {
  id: 'welcome',
  role: 'support',
  content: `Assalam-o-Alaikum! Welcome to Amir Fast Food Customer Support. Ask us about orders, payments, delivery, general questions, or any complaints and support issues. This is an automated support desk; for urgent direct assistance, please call ${SHOP_PHONE_LOCAL}.`,
  createdAt: new Date().toISOString(),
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
    const existing = window.sessionStorage.getItem(SESSION_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
      return existing;
    }
    const randomPart =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
    const nextId = `cs_${randomPart.slice(0, 28)}`;
    window.sessionStorage.setItem(SESSION_KEY, nextId);
    return nextId;
  } catch {
    return `cs_${Date.now()}`;
  }
}

function loadStoredMessages(): SupportChatMessage[] {
  if (typeof window === 'undefined') return [WELCOME_MESSAGE];
  try {
    const raw = window.sessionStorage.getItem(HISTORY_KEY);
    if (!raw) return [WELCOME_MESSAGE];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed;
    }
  } catch {
    /* ignore */
  }
  return [WELCOME_MESSAGE];
}

export function CustomerSupportDrawer({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const [sessionId] = useState<string>(() => getOrCreateSupportSessionId());
  const [messages, setMessages] = useState<SupportChatMessage[]>(() => loadStoredMessages());
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [serviceStatus, setServiceStatus] = useState<'checking' | 'available' | 'unavailable'>('checking');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.sessionStorage.setItem(HISTORY_KEY, JSON.stringify(messages.slice(-50)));
    } catch {
      /* ignore */
    }
  }, [messages]);

  const checkAvailabilityAndSync = async () => {
    setServiceStatus('checking');
    setErrorMessage(null);
    try {
      const status = await getSupportStatusFn();
      if (!status?.available) {
        setServiceStatus('unavailable');
        return;
      }
      setServiceStatus('available');
      try {
        const synced = await getSupportMessagesFn(sessionId);
        if (synced?.serviceAvailable && Array.isArray(synced.messages) && synced.messages.length > 0) {
          setMessages([WELCOME_MESSAGE, ...synced.messages]);
        }
      } catch {
        // Keep local history if sync fails transiently
      }
    } catch {
      setServiceStatus('unavailable');
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    void checkAvailabilityAndSync();
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 100);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending, errorMessage, noticeMessage]);

  const handleSend = async (rawText?: string) => {
    const text = (rawText ?? input).trim();
    if (!text || sending) return;

    setErrorMessage(null);
    setNoticeMessage(null);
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

      if (!res.serviceAvailable) {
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

      if (res.pendingReply && res.notice) {
        setNoticeMessage(res.notice);
      }
    } catch (err: any) {
      const msg =
        err?.message ||
        `Customer Support is temporarily unavailable. Please try again or call ${SHOP_PHONE_DISPLAY}.`;
      setErrorMessage(msg);
      if (String(msg).toLowerCase().includes('unavailable') || String(msg).toLowerCase().includes('fetch')) {
        setServiceStatus('unavailable');
      }
    } finally {
      setSending(false);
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
        className="relative flex flex-col w-full max-w-md h-full bg-card text-card-foreground border-l border-border shadow-2xl"
      >
        {/* Header */}
        <header className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-border bg-secondary/40">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-xl bg-primary/15 text-primary flex items-center justify-center shrink-0">
              <Headphones className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="customer-support-heading"
                className="font-display text-base font-bold leading-tight truncate"
              >
                Customer Support
              </h2>
              <p className="text-xs text-muted-foreground truncate">
                Orders, payments, delivery &amp; support issues
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Customer Support"
            className="inline-flex items-center justify-center h-9 w-9 rounded-xl text-muted-foreground hover:bg-accent hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>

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

          {messages.length === 1 && serviceStatus !== 'unavailable' && (
            <div className="pt-1 flex flex-wrap gap-2" aria-label="Quick support topics">
              {QUICK_TOPICS.map(topic => (
                <button
                  key={topic}
                  type="button"
                  disabled={sending}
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
              disabled={sending}
              placeholder="Ask about orders, payments, delivery, or complaints..."
              aria-label="Customer Support message input"
              className="flex-1 h-10 px-3.5 rounded-xl border border-input bg-background text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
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
