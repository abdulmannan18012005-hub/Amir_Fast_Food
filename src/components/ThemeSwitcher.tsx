import React, { useState, useRef, useEffect } from 'react';
import { Palette, Sun, Moon, Check } from 'lucide-react';
import { useClickOutside } from '../hooks/useClickOutside';

interface ThemeOption {
  id: string;
  label: string;
  color: string;
  hsl: string;
  hoverHsl: string;
  textLightHsl: string;
  textDarkHsl: string;
}

// All swatches calibrated for >= 4.6:1 WCAG AA contrast with pure white (#FFFFFF) button text
const THEMES: ThemeOption[] = [
  {
    id: 'orange',
    label: 'Paprika (Brand)',
    color: '#C93F0F',
    hsl: '15 86% 42%',
    hoverHsl: '15 88% 35%',
    textLightHsl: '15 88% 36%',
    textDarkHsl: '16 92% 66%',
  },
  {
    id: 'red',
    label: 'Crimson',
    color: '#B91C1C',
    hsl: '0 74% 42%',
    hoverHsl: '0 74% 35%',
    textLightHsl: '0 74% 38%',
    textDarkHsl: '0 85% 68%',
  },
  {
    id: 'green',
    label: 'Herb Green',
    color: '#15803D',
    hsl: '142 71% 29%',
    hoverHsl: '142 76% 24%',
    textLightHsl: '142 71% 28%',
    textDarkHsl: '142 68% 60%',
  },
  {
    id: 'blue',
    label: 'Cobalt',
    color: '#1D4ED8',
    hsl: '224 76% 48%',
    hoverHsl: '224 76% 40%',
    textLightHsl: '224 76% 42%',
    textDarkHsl: '217 91% 68%',
  },
  {
    id: 'purple',
    label: 'Plum',
    color: '#7E22CE',
    hsl: '272 72% 47%',
    hoverHsl: '272 72% 39%',
    textLightHsl: '272 72% 42%',
    textDarkHsl: '270 90% 72%',
  },
];

const COLOR_KEY = 'amir_theme_color';
const MODE_KEY = 'amir_theme_mode';

function applyThemeTokens(theme: ThemeOption, isDark: boolean) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.toggle('dark', isDark);
  root.style.setProperty('--primary', theme.hsl);
  root.style.setProperty('--primary-hover', theme.hoverHsl);
  root.style.setProperty('--primary-foreground', '0 0% 100%');
  root.style.setProperty('--primary-text', isDark ? theme.textDarkHsl : theme.textLightHsl);
  root.style.setProperty('--ring', theme.hsl);
}

export function ThemeSwitcher() {
  const [isOpen, setIsOpen] = useState(false);
  const [activeThemeId, setActiveThemeId] = useState<string>('orange');
  const [isDark, setIsDark] = useState<boolean>(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useClickOutside(dropdownRef, () => setIsOpen(false));

  useEffect(() => {
    try {
      const savedColor = localStorage.getItem(COLOR_KEY) || 'orange';
      const savedMode = localStorage.getItem(MODE_KEY);
      const dark = savedMode === 'dark';
      const found = THEMES.find(t => t.id === savedColor) || THEMES[0];
      setActiveThemeId(found.id);
      setIsDark(dark);
      applyThemeTokens(found, dark);
    } catch {
      applyThemeTokens(THEMES[0], false);
    }
  }, []);

  const changeTheme = (theme: ThemeOption) => {
    setActiveThemeId(theme.id);
    applyThemeTokens(theme, isDark);
    try {
      localStorage.setItem(COLOR_KEY, theme.id);
    } catch {}
    setIsOpen(false);
  };

  const toggleMode = (nextDark: boolean) => {
    setIsDark(nextDark);
    const current = THEMES.find(t => t.id === activeThemeId) || THEMES[0];
    applyThemeTokens(current, nextDark);
    try {
      localStorage.setItem(MODE_KEY, nextDark ? 'dark' : 'light');
    } catch {}
  };

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setIsOpen(prev => !prev)}
        className="inline-flex items-center justify-center h-9 w-9 rounded-xl text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ring-offset-background shrink-0"
        title="Appearance & theme"
        aria-label="Change theme"
        aria-expanded={isOpen}
        aria-haspopup="dialog"
      >
        <Palette className="h-[18px] w-[18px]" aria-hidden="true" />
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-label="Appearance settings"
          className="absolute right-0 top-full mt-2 w-60 rounded-2xl border border-border bg-card text-card-foreground p-3.5 shadow-xl z-50 animate-in fade-in zoom-in-95 duration-150 space-y-3.5"
        >
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-2">
              Appearance
            </p>
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-secondary border border-border/70">
              <button
                type="button"
                onClick={() => toggleMode(false)}
                className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg text-xs font-semibold transition-all ${
                  !isDark
                    ? 'bg-card text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Sun className="h-3.5 w-3.5" aria-hidden="true" />
                Light
              </button>
              <button
                type="button"
                onClick={() => toggleMode(true)}
                className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg text-xs font-semibold transition-all ${
                  isDark
                    ? 'bg-card text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Moon className="h-3.5 w-3.5" aria-hidden="true" />
                Dark
              </button>
            </div>
          </div>

          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-2">
              Accent Color
            </p>
            <div className="grid grid-cols-5 gap-2">
              {THEMES.map((theme) => {
                const selected = activeThemeId === theme.id;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => changeTheme(theme)}
                    className={`h-8 w-8 rounded-full inline-flex items-center justify-center transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ring-offset-card ${
                      selected ? 'ring-2 ring-foreground scale-105' : 'hover:scale-110'
                    }`}
                    style={{ backgroundColor: theme.color }}
                    aria-label={`Set theme to ${theme.label}`}
                    title={theme.label}
                  >
                    {selected && <Check className="h-4 w-4 text-white stroke-[3]" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
