import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Search, X, ArrowRight } from 'lucide-react';
import { searchMenuItems } from '../../lib/backendApi';
import { getValidCompareAtPrice } from '../../lib/cart';
import { resolveProductPhoto } from '../../lib/photoCatalog';
import type { MenuItem } from '../../types';

export function HeaderSearch() {
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<MenuItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const focusTimer = setTimeout(() => {
      inputRef.current?.focus();
    }, 30);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setIsSearching(false);
      return;
    }
    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const res = await searchMenuItems({ data: trimmed });
        setResults(res || []);
      } catch (err) {
        console.error(err);
      } finally {
        setIsSearching(false);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);

  const handleSelectQuery = (searchText: string) => {
    const clean = searchText.trim();
    setIsOpen(false);
    if (!clean) return;
    navigate({
      to: '/menu',
      search: { q: clean },
    });
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="inline-flex items-center justify-center h-9 w-9 rounded-xl text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring shrink-0"
        aria-label="Search menu"
        title="Search menu"
      >
        <Search className="h-[18px] w-[18px]" aria-hidden="true" />
      </button>

      {isOpen && (
        <div
          className="fixed inset-0 z-[75] bg-black/55 backdrop-blur-sm flex items-start justify-center pt-16 sm:pt-24 px-4 animate-in fade-in duration-150"
          onClick={() => setIsOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Search Amir Fast Food menu"
        >
          <div
            className="w-full max-w-lg bg-card text-card-foreground border border-border rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (query.trim()) {
                  handleSelectQuery(query);
                }
              }}
              className="flex items-center gap-2.5 p-3.5 sm:p-4 border-b border-border"
            >
              <Search size={18} className="text-primary shrink-0" aria-hidden="true" />
              <input
                ref={inputRef}
                type="text"
                inputMode="search"
                enterKeyHint="search"
                aria-label="Search menu items"
                placeholder="Search burgers, shawarma, pizza, deals..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="flex-1 bg-transparent text-sm sm:text-base text-foreground placeholder:text-muted-foreground focus:outline-none min-w-0"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    inputRef.current?.focus();
                  }}
                  className="text-xs font-medium text-muted-foreground hover:text-foreground px-2 py-1 rounded-lg hover:bg-secondary"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close search overlay"
                className="p-1.5 text-muted-foreground hover:text-foreground rounded-xl hover:bg-secondary shrink-0"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </form>

            <div className="max-h-[65dvh] overflow-y-auto p-2.5 sm:p-3">
              {!query.trim() ? (
                <p className="p-5 text-center text-xs sm:text-sm text-muted-foreground leading-relaxed">
                  Type an item name (e.g. Zinger, Shawarma, Crown Crust, Deal) to search the menu.
                  <span className="hidden sm:inline"> Press Esc to close.</span>
                </p>
              ) : isSearching ? (
                <div className="p-6 text-center text-sm text-muted-foreground animate-pulse">Searching menu...</div>
              ) : results.length > 0 ? (
                <div className="space-y-1">
                  {results.map(item => {
                    const photo = resolveProductPhoto(item);
                    const compareAt = getValidCompareAtPrice(item.price, item.original_price);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleSelectQuery(item.name)}
                        className="w-full text-left flex items-center gap-3 p-2.5 hover:bg-secondary/70 rounded-xl transition-colors"
                      >
                        <img
                          src={photo.src}
                          alt={item.name}
                          onError={(e) => {
                            e.currentTarget.src = '/placeholder.webp';
                          }}
                          className={`w-12 h-12 rounded-xl bg-secondary shrink-0 ${
                            photo.fit === 'contain' ? 'object-contain p-1' : 'object-cover'
                          }`}
                        />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-bold text-foreground truncate">{item.name}</p>
                          {item.description && (
                            <p className="text-xs text-muted-foreground truncate">{item.description}</p>
                          )}
                        </div>
                        <div className="text-right whitespace-nowrap shrink-0">
                          {compareAt && (
                            <span className="price-num block text-[11px] text-muted-foreground line-through leading-none">
                              PKR {compareAt.toLocaleString()}
                            </span>
                          )}
                          <span className="price-num text-xs sm:text-sm text-primary font-bold">
                            PKR {item.price.toLocaleString()}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => handleSelectQuery(query)}
                    className="w-full mt-2 py-2.5 px-4 rounded-xl bg-secondary hover:bg-secondary/80 text-primary text-xs sm:text-sm font-bold transition-colors inline-flex items-center justify-center gap-1.5"
                  >
                    <span>View all results for &ldquo;{query.trim()}&rdquo; on Menu</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <div className="p-6 text-center text-sm text-muted-foreground">
                  No available items found matching &ldquo;{query.trim()}&rdquo;.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
