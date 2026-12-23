import { createFileRoute, Link } from '@tanstack/react-router';
import { seo } from '../lib/seo';
import { usePublishedLayout } from '../lib/layoutContext';
import { useShopStatus } from '../hooks/useShopStatus';
import { Bot, ArrowRight, UtensilsCrossed, Headphones, Sparkles, CheckCircle2 } from 'lucide-react';
import React from 'react';

export const Route = createFileRoute('/chat')({
  head: () => seo({ title: 'Chat with AmirBot', description: 'Order via our AI assistant AmirBot.', path: '/chat' }),
  component: ChatPage,
});

const CAPABILITIES = [
  'Explore live menu items, deals, and exact PKR prices',
  'Get personalized food recommendations in English, Urdu, or Roman Urdu',
  'Build and confirm your cart step-by-step without leaving chat',
  'Check live shop hours, delivery fees, and active order status',
];

function ChatPage() {
  const cartCopy = usePublishedLayout().cart;
  const shopStatus = useShopStatus();

  React.useEffect(() => {
    window.dispatchEvent(new Event('openAmirBot'));
  }, []);

  return (
    <div className="container py-10 sm:py-16 w-full min-w-0">
      <div className="max-w-3xl mx-auto card-craft p-6 sm:p-10 md:p-12 space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-center gap-5 pb-6 border-b border-border">
          <div className="w-16 h-16 rounded-2xl bg-primary/10 border border-primary/20 text-primary flex items-center justify-center shrink-0 relative">
            <Bot className="h-8 w-8" aria-hidden="true" />
            <span className="absolute -top-1 -right-1 w-3.5 h-3.5 bg-emerald-500 rounded-full ring-2 ring-card" />
          </div>
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.16em] text-primary">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              AI Ordering Assistant · {shopStatus.open ? 'Open Now' : `Opens ${shopStatus.opensAtLabel} PKT`}
            </span>
            <h1 className="font-display text-2xl sm:text-4xl font-extrabold text-foreground tracking-tight">
              {cartCopy.chatHeading}
            </h1>
            <p className="text-sm sm:text-base text-muted-foreground leading-relaxed">
              {cartCopy.chatSubheading}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {CAPABILITIES.map((cap) => (
            <div key={cap} className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-secondary/60 border border-border/70 text-sm text-foreground">
              <CheckCircle2 className="h-4 w-4 text-primary shrink-0 mt-0.5" aria-hidden="true" />
              <span className="leading-snug">{cap}</span>
            </div>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event('openAmirBot'))}
            className="btn-craft-primary h-12 px-8 text-sm sm:text-base"
          >
            <Bot className="h-4 w-4" aria-hidden="true" />
            <span>{cartCopy.chatButtonLabel}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
          <Link to="/menu" preload="intent" className="btn-craft-secondary h-12 px-6 text-sm">
            <UtensilsCrossed className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Browse Menu</span>
          </Link>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event('openCustomerSupport'))}
            className="btn-craft-secondary h-12 px-6 text-sm"
          >
            <Headphones className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Customer Support</span>
          </button>
        </div>
      </div>
    </div>
  );
}
