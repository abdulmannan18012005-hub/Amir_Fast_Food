import { createFileRoute } from '@tanstack/react-router';
import { seo } from '../lib/seo';
import { getPublishedLayoutFn } from '../lib/backendApi';
import { usePublishedLayout } from '../lib/layoutContext';
import { DEFAULT_SITE_LAYOUT } from '../lib/layoutContent';
import { FileText } from 'lucide-react';
import React from 'react';

export const Route = createFileRoute('/terms')({
  staleTime: 0,
  gcTime: 0,
  loader: async () => ({ layout: await getPublishedLayoutFn() }),
  head: ({ loaderData }) => {
    const terms = loaderData?.layout?.terms || DEFAULT_SITE_LAYOUT.terms;
    return seo({ title: terms.seoTitle, description: terms.seoDescription, path: '/terms' });
  },
  component: TermsPage,
});

function renderLegalBody(body: string) {
  const lines = body.split('\n').map(l => l.trim()).filter(Boolean);
  const bullets = lines.filter(l => l.startsWith('•'));
  const paragraphs = lines.filter(l => !l.startsWith('•'));
  return (
    <>
      {paragraphs.map((p, idx) => (
        <p key={`p-${idx}`} className={idx < paragraphs.length - 1 || bullets.length > 0 ? 'mb-2.5' : ''}>{p}</p>
      ))}
      {bullets.length > 0 && (
        <ul className="list-disc pl-5 space-y-1.5 text-sm">
          {bullets.map((b, idx) => (
            <li key={`b-${idx}`}>{b.replace(/^•\s*/, '')}</li>
          ))}
        </ul>
      )}
    </>
  );
}

function TermsPage() {
  const terms = usePublishedLayout().terms;
  const visibleSections = terms.sections.filter(s => s.visible !== false);

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 sm:py-16 w-full">
      <article className="card-craft p-6 sm:p-10 md:p-12 shadow-sm">
        <header className="pb-6 mb-8 border-b border-border space-y-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.16em] text-primary">
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            Policies &amp; Service Terms
          </span>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold text-foreground tracking-tight">
            {terms.title}
          </h1>
          <p className="text-muted-foreground text-sm">{terms.lastUpdated}</p>
        </header>

        <div className="space-y-8 text-muted-foreground leading-relaxed text-[15px]">
          {visibleSections.map(sec => (
            <section key={sec.id}>
              <h2 className="font-display text-lg sm:text-xl font-bold text-foreground mb-2.5">{sec.title}</h2>
              {renderLegalBody(sec.body)}
            </section>
          ))}
        </div>
      </article>
    </div>
  );
}
