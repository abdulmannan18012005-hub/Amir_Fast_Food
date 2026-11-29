import React from 'react';
import { Link } from '@tanstack/react-router';
import { sanitizeLinkHref } from '../../lib/layoutContent';

interface StorefrontLinkProps {
  href: string;
  fallback?: string;
  className?: string;
  activeProps?: Record<string, any>;
  ariaLabel?: string;
  children: React.ReactNode;
  allowActions?: boolean;
  allowContactSchemes?: boolean;
  onAction?: (action: 'action:amirbot' | 'action:cart') => void;
}

/**
 * Renders an internal TanStack Router <Link>, an interactive drawer trigger
 * (`action:amirbot` / `action:cart`), a `tel:` / `mailto:` anchor, or a safe external <a>.
 */
export function StorefrontLink({
  href,
  fallback = '/menu',
  className,
  activeProps,
  ariaLabel,
  children,
  allowActions = true,
  allowContactSchemes = true,
  onAction,
}: StorefrontLinkProps) {
  const safeHref = sanitizeLinkHref(href, fallback, {
    allowActions,
    allowHttp: true,
    allowContactSchemes,
  });

  if (safeHref === 'action:amirbot' || safeHref === 'action:cart') {
    return (
      <button
        type="button"
        aria-label={ariaLabel}
        onClick={() => {
          if (onAction) {
            onAction(safeHref);
          } else if (typeof window !== 'undefined') {
            window.dispatchEvent(new Event(safeHref === 'action:amirbot' ? 'openAmirBot' : 'openCart'));
          }
        }}
        className={className}
      >
        {children}
      </button>
    );
  }

  if (safeHref.startsWith('/')) {
    return (
      <Link
        to={safeHref as any}
        preload="intent"
        aria-label={ariaLabel}
        className={className}
        activeProps={activeProps}
      >
        {children}
      </Link>
    );
  }

  if (/^(tel:|mailto:)/i.test(safeHref)) {
    return (
      <a href={safeHref} aria-label={ariaLabel} className={className}>
        {children}
      </a>
    );
  }

  return (
    <a
      href={safeHref}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={ariaLabel}
      className={className}
    >
      {children}
    </a>
  );
}
