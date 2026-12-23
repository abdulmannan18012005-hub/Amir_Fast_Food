import React, { useState, useEffect, useRef } from 'react';
import { Download, Share, X, Check, Smartphone } from 'lucide-react';

const DISMISS_KEY = 'pwa_install_dismissed_until';
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export function CustomerInstallPrompt() {
  const [isOpen, setIsOpen] = useState(false);
  const [platform, setPlatform] = useState<'android' | 'ios' | 'desktop' | null>(null);
  const [hasPrompt, setHasPrompt] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) return;

    const isStandalone = typeof window !== 'undefined' && (
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as any).standalone === true ||
      (document.referrer && document.referrer.includes('android-app://'))
    );
    if (isStandalone) return;

    try {
      const dismissedUntil = Number(localStorage.getItem(DISMISS_KEY)) || 0;
      if (Date.now() < dismissedUntil) return;
    } catch {}

    const ua = typeof navigator !== 'undefined' ? navigator.userAgent.toLowerCase() : '';
    const isIos = /iphone|ipad|ipod/.test(ua);
    const isAndroid = /android/.test(ua);
    setPlatform(isIos ? 'ios' : isAndroid ? 'android' : 'desktop');

    const handlePromptReady = () => {
      if ((window as any).__deferredPwaPrompt) {
        setHasPrompt(true);
      }
    };
    if ((window as any).__deferredPwaPrompt) {
      setHasPrompt(true);
    }
    window.addEventListener('pwaPromptReady', handlePromptReady);

    const timer = setTimeout(() => {
      setIsOpen(true);
    }, 2500);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('pwaPromptReady', handlePromptReady);
    };
  }, []);

  const handleDismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now() + SNOOZE_MS));
    } catch {}
    setIsOpen(false);
  };

  const handleInstallClick = async () => {
    const prompt = (window as any).__deferredPwaPrompt;
    if (prompt) {
      prompt.prompt();
      try {
        const choice = await prompt.userChoice;
        if (choice.outcome === 'accepted') {
          (window as any).__deferredPwaPrompt = null;
          setIsOpen(false);
        } else {
          handleDismiss();
        }
      } catch {
        setIsOpen(false);
      }
    } else {
      handleDismiss();
    }
  };

  if (!isOpen) return null;

  return (
    <>
      <div
        className="fixed inset-0 bg-black/50 backdrop-blur-[2px] z-[75] animate-in fade-in duration-200"
        onClick={handleDismiss}
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="install-title"
        className="fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-6 md:right-6 md:left-auto md:w-[390px] z-[80] bg-card text-card-foreground border border-border shadow-2xl rounded-2xl p-5 overflow-hidden animate-in slide-in-from-bottom duration-200"
      >
        <div className="flex justify-between items-start gap-3 mb-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-primary flex items-center justify-center text-primary-foreground shadow-sm shrink-0">
              <Smartphone className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 id="install-title" className="font-display font-bold text-base text-foreground leading-tight">
                Install Amir Fast Food
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Fast 1-tap ordering &amp; live delivery updates
              </p>
            </div>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={handleDismiss}
            aria-label="Close install prompt"
            className="p-1.5 text-muted-foreground hover:text-foreground rounded-xl hover:bg-secondary transition-colors shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {platform === 'ios' ? (
          <div className="bg-secondary/60 rounded-xl p-3.5 border border-border/70 text-xs text-foreground space-y-2 mb-4">
            <p className="font-semibold text-foreground">To add to your iPhone / iPad:</p>
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-primary/15 text-primary font-bold flex items-center justify-center text-[11px] shrink-0">1</span>
              <span>Tap the <strong>Share</strong> icon <Share className="inline w-3.5 h-3.5 text-primary mx-0.5" aria-hidden="true" /> in Safari&apos;s toolbar</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-primary/15 text-primary font-bold flex items-center justify-center text-[11px] shrink-0">2</span>
              <span>Select <strong>Add to Home Screen</strong></span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-primary/15 text-primary font-bold flex items-center justify-center text-[11px] shrink-0">3</span>
              <span>Tap <strong>Add</strong> in the top right</span>
            </div>
          </div>
        ) : platform === 'android' && hasPrompt ? (
          <div className="bg-secondary/60 rounded-xl p-3 border border-border/70 text-xs text-muted-foreground mb-4 leading-relaxed">
            Add Amir Fast Food to your home screen for quick 1-tap ordering and real-time order tracking.
          </div>
        ) : (
          <div className="bg-secondary/60 rounded-xl p-3 border border-border/70 text-xs text-muted-foreground mb-4 leading-relaxed">
            Open your browser menu and select <strong className="text-foreground">Add to Home screen</strong> or <strong className="text-foreground">Install App</strong>.
          </div>
        )}

        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={handleDismiss}
            className="btn-craft-secondary flex-1 h-10 text-xs"
          >
            Not now
          </button>

          {platform === 'android' && hasPrompt ? (
            <button
              type="button"
              onClick={handleInstallClick}
              className="btn-craft-primary flex-1 h-10 text-xs"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Install Now</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleDismiss}
              className="btn-craft-primary flex-1 h-10 text-xs"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Got it</span>
            </button>
          )}
        </div>
      </div>
    </>
  );
}
