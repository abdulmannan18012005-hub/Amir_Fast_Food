import React, { useMemo } from 'react';
import { Globe, FileText, Sparkles, Phone, AlertCircle, ExternalLink } from 'lucide-react';
import {
  PUBLIC_PAGE_REGISTRY,
  SPECIAL_LINK_ACTIONS,
  isValidInternalPublicPath,
  validateAdminDestinationInput,
} from '../../lib/layoutContent';

interface LinkDestinationPickerProps {
  label?: string;
  helperText?: string;
  value: string;
  onChange: (nextHref: string) => void;
  isDark?: boolean;
  allowActions?: boolean;
  allowContactSchemes?: boolean;
  externalOnly?: boolean;
  allowEmpty?: boolean;
  placeholder?: string;
}

type LinkMode = 'internal' | 'external' | 'action' | 'contact';

function detectMode(
  val: string,
  options: { allowActions?: boolean; allowContactSchemes?: boolean; externalOnly?: boolean }
): LinkMode {
  const trimmed = String(val || '').trim();
  if (options.externalOnly) return 'external';
  if (options.allowActions && (trimmed === 'action:amirbot' || trimmed === 'action:cart')) {
    return 'action';
  }
  if (options.allowContactSchemes && (/^tel:/i.test(trimmed) || /^mailto:/i.test(trimmed))) {
    return 'contact';
  }
  if (!trimmed || trimmed.startsWith('/')) {
    return 'internal';
  }
  return 'external';
}

export function LinkDestinationPicker({
  label,
  helperText,
  value,
  onChange,
  isDark = false,
  allowActions = false,
  allowContactSchemes = false,
  externalOnly = false,
  allowEmpty = false,
  placeholder = 'https://example.com',
}: LinkDestinationPickerProps) {
  const mode = useMemo(
    () => detectMode(value, { allowActions, allowContactSchemes, externalOnly }),
    [value, allowActions, allowContactSchemes, externalOnly]
  );

  const trimmed = String(value || '').trim();
  const matchedRegistered = PUBLIC_PAGE_REGISTRY.find(p => p.path === trimmed);
  const validationError = useMemo(() => {
    if (mode === 'external') {
      return validateAdminDestinationInput(trimmed, {
        allowEmpty,
        externalOnly: true,
      });
    }
    if (mode === 'contact') {
      return validateAdminDestinationInput(trimmed, {
        allowEmpty,
        allowContactSchemes: true,
      });
    }
    if (mode === 'internal' && trimmed && !isValidInternalPublicPath(trimmed)) {
      return 'Select one of the public pages above.';
    }
    return null;
  }, [mode, trimmed, allowEmpty]);

  const inputCls = isDark
    ? 'w-full px-3 py-2 rounded-xl border border-slate-700 bg-slate-950 text-white text-sm focus:outline-none focus:border-primary'
    : 'w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 text-sm focus:outline-none focus:border-primary';

  const switchMode = (nextMode: LinkMode) => {
    if (nextMode === mode) return;
    if (nextMode === 'internal') {
      onChange('/menu');
    } else if (nextMode === 'external') {
      onChange(trimmed.startsWith('http') ? trimmed : 'https://');
    } else if (nextMode === 'action') {
      onChange('action:amirbot');
    } else if (nextMode === 'contact') {
      onChange('tel:+923014265785');
    }
  };

  const contactKind = trimmed.toLowerCase().startsWith('mailto:') ? 'mailto' : 'tel';
  const contactRawValue = contactKind === 'mailto'
    ? trimmed.replace(/^mailto:/i, '')
    : trimmed.replace(/^tel:/i, '');

  return (
    <div className="space-y-1.5">
      {label && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className={`block text-xs font-bold uppercase tracking-wider ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
            {label}
          </label>
          {!externalOnly && (
            <div className={`inline-flex rounded-lg border p-0.5 text-[11px] font-bold ${isDark ? 'border-slate-700 bg-slate-950' : 'border-slate-300 bg-slate-100'}`}>
              <button
                type="button"
                onClick={() => switchMode('internal')}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md transition-colors ${
                  mode === 'internal'
                    ? 'bg-primary text-primary-foreground'
                    : isDark ? 'text-slate-400 hover:text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileText size={11} /> Page
              </button>
              <button
                type="button"
                onClick={() => switchMode('external')}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md transition-colors ${
                  mode === 'external'
                    ? 'bg-primary text-primary-foreground'
                    : isDark ? 'text-slate-400 hover:text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Globe size={11} /> External
              </button>
              {allowActions && (
                <button
                  type="button"
                  onClick={() => switchMode('action')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md transition-colors ${
                    mode === 'action'
                      ? 'bg-primary text-primary-foreground'
                      : isDark ? 'text-slate-400 hover:text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Sparkles size={11} /> Action
                </button>
              )}
              {allowContactSchemes && (
                <button
                  type="button"
                  onClick={() => switchMode('contact')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md transition-colors ${
                    mode === 'contact'
                      ? 'bg-primary text-primary-foreground'
                      : isDark ? 'text-slate-400 hover:text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Phone size={11} /> Phone/Email
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {!label && !externalOnly && (
        <div className="flex flex-wrap gap-1 mb-1">
          {(['internal', 'external', ...(allowActions ? ['action'] : []), ...(allowContactSchemes ? ['contact'] : [])] as LinkMode[]).map(m => (
            <button
              key={m}
              type="button"
              onClick={() => switchMode(m)}
              className={`px-2 py-0.5 rounded-md text-[11px] font-bold border transition-colors ${
                mode === m
                  ? 'bg-primary text-primary-foreground border-primary'
                  : isDark ? 'border-slate-700 text-slate-400 hover:text-white' : 'border-slate-300 text-slate-600 hover:text-slate-900'
              }`}
            >
              {m === 'internal' ? 'Internal Page' : m === 'external' ? 'External URL' : m === 'action' ? 'Interactive Drawer' : 'Phone / Email'}
            </button>
          ))}
        </div>
      )}

      {mode === 'internal' && (
        <div className="space-y-1">
          <select
            aria-label={label ? `${label} page` : 'Select public page'}
            className={inputCls}
            value={matchedRegistered ? matchedRegistered.path : trimmed}
            onChange={e => onChange(e.target.value)}
          >
            {allowEmpty && <option value="">No link (display only)</option>}
            {PUBLIC_PAGE_REGISTRY.map(p => (
              <option key={p.id} value={p.path}>
                {p.label} ({p.path})
              </option>
            ))}
            {trimmed && !matchedRegistered && isValidInternalPublicPath(trimmed) && (
              <option value={trimmed}>Custom Internal Route ({trimmed})</option>
            )}
          </select>
          {trimmed && (
            <div className={`text-[11px] font-mono px-1 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              Target route: <span className="font-bold text-primary">{trimmed}</span>
            </div>
          )}
        </div>
      )}

      {mode === 'action' && (
        <select
          aria-label={label ? `${label} action` : 'Select interactive action'}
          className={inputCls}
          value={trimmed}
          onChange={e => onChange(e.target.value)}
        >
          {SPECIAL_LINK_ACTIONS.map(act => (
            <option key={act.id} value={act.href}>
              {act.label} — {act.description}
            </option>
          ))}
        </select>
      )}

      {mode === 'contact' && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <select
            aria-label="Contact link type"
            className={inputCls}
            value={contactKind}
            onChange={e => {
              const nextKind = e.target.value;
              onChange(nextKind === 'mailto' ? `mailto:${contactRawValue.includes('@') ? contactRawValue : 'orders@example.com'}` : `tel:${contactRawValue}`);
            }}
          >
            <option value="tel">Phone Call (tel:)</option>
            <option value="mailto">Email Address (mailto:)</option>
          </select>
          <input
            type={contactKind === 'mailto' ? 'email' : 'text'}
            className={`${inputCls} sm:col-span-2`}
            value={contactRawValue}
            placeholder={contactKind === 'mailto' ? 'contact@amirfastfood.com' : '+923014265785'}
            onChange={e => onChange(`${contactKind}:${e.target.value.trim()}`)}
          />
        </div>
      )}

      {mode === 'external' && (
        <div className="flex items-center gap-2">
          <input
            type="url"
            aria-label={label ? `${label} URL` : 'External URL'}
            className={`${inputCls} ${validationError ? 'border-red-500 focus:border-red-500' : ''}`}
            value={value}
            onChange={e => onChange(e.target.value)}
            placeholder={placeholder}
          />
          {!validationError && trimmed.startsWith('http') && (
            <a
              href={trimmed}
              target="_blank"
              rel="noopener noreferrer"
              title="Open external destination in new tab"
              className={`shrink-0 p-2.5 rounded-xl border transition-colors ${
                isDark ? 'border-slate-700 hover:bg-slate-800 text-slate-300' : 'border-slate-300 hover:bg-slate-100 text-slate-700'
              }`}
            >
              <ExternalLink size={15} />
            </a>
          )}
        </div>
      )}

      {validationError && (
        <p role="alert" className="text-xs text-red-500 font-semibold flex items-center gap-1">
          <AlertCircle size={13} /> {validationError}
        </p>
      )}
      {helperText && !validationError && (
        <p className={`text-[11px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{helperText}</p>
      )}
    </div>
  );
}
