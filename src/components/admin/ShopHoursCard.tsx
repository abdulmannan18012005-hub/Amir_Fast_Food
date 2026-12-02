import React, { useEffect, useState } from 'react';
import { Clock, RotateCcw, Save, CheckCircle2, AlertTriangle, ChevronDown, ChevronUp, Loader2 } from 'lucide-react';
import { useAdminContext } from './AdminContext';
import { adminCall } from '../../lib/adminSession';
import { getAdminShopHoursFn, resetShopHoursFn, saveShopHoursFn } from '../../server/shopSettings';
import {
  DEFAULT_SHOP_HOURS,
  formatShopHoursDisplay,
  getShopStatus,
  isOvernightSchedule,
  normalizeShopHours,
  validateShopHours,
  type ShopOperatingHours,
} from '../../lib/shop';
import { friendlyMessage } from '../../lib/errors';

const PRESETS: Array<{ label: string; openTime: string; closeTime: string }> = [
  { label: '6:00 PM – 2:00 AM (Default)', openTime: '18:00', closeTime: '02:00' },
  { label: '2:00 PM – 2:00 AM', openTime: '14:00', closeTime: '02:00' },
  { label: '12:00 PM – 12:00 AM', openTime: '12:00', closeTime: '00:00' },
  { label: '11:00 AM – 11:00 PM', openTime: '11:00', closeTime: '23:00' },
];

export function ShopHoursCard() {
  const { theme } = useAdminContext();
  const isDark = theme === 'dark';

  const [savedHours, setSavedHours] = useState<ShopOperatingHours>(DEFAULT_SHOP_HOURS);
  const [openTime, setOpenTime] = useState(DEFAULT_SHOP_HOURS.openTime);
  const [closeTime, setCloseTime] = useState(DEFAULT_SHOP_HOURS.closeTime);
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  useEffect(() => {
    let active = true;
    adminCall(getAdminShopHoursFn, {})
      .then((res) => {
        if (!active || !res) return;
        const norm = normalizeShopHours(res);
        setSavedHours(norm);
        setOpenTime(norm.openTime);
        setCloseTime(norm.closeTime);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });

    const tick = setInterval(() => setNow(new Date()), 30_000);
    return () => {
      active = false;
      clearInterval(tick);
    };
  }, []);

  const currentStatus = getShopStatus(now, savedHours);
  const candidateCheck = validateShopHours(openTime, closeTime);
  const candidatePreviewStatus = candidateCheck.ok
    ? getShopStatus(now, candidateCheck.value)
    : null;
  const isDirty = openTime !== savedHours.openTime || closeTime !== savedHours.closeTime;
  const isDefaultSaved =
    savedHours.openTime === DEFAULT_SHOP_HOURS.openTime &&
    savedHours.closeTime === DEFAULT_SHOP_HOURS.closeTime;

  const broadcastHoursUpdate = (next: ShopOperatingHours) => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('amirShopHoursUpdated', { detail: next }));
    }
  };

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setFeedback(null);
    const check = validateShopHours(openTime, closeTime);
    if (!check.ok) {
      setFeedback({ type: 'error', msg: check.error });
      return;
    }

    setSaving(true);
    try {
      const res = await adminCall(saveShopHoursFn, {
        openTime: check.value.openTime,
        closeTime: check.value.closeTime,
      });
      if (res?.success && res.hours) {
        const next = normalizeShopHours(res.hours);
        setSavedHours(next);
        setOpenTime(next.openTime);
        setCloseTime(next.closeTime);
        broadcastHoursUpdate(next);
        setFeedback({
          type: 'success',
          msg: `Saved! Storefront, checkout, order validation & AmirBot now use ${formatShopHoursDisplay(next)} PKT.`,
        });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', msg: friendlyMessage(err, 'Failed to update operating hours.') });
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefault = async () => {
    setFeedback(null);
    setSaving(true);
    try {
      const res = await adminCall(resetShopHoursFn, {});
      if (res?.success && res.hours) {
        const next = normalizeShopHours(res.hours);
        setSavedHours(next);
        setOpenTime(next.openTime);
        setCloseTime(next.closeTime);
        broadcastHoursUpdate(next);
        setFeedback({
          type: 'success',
          msg: 'Operating hours reset to default (Every day, 6:00 PM – 2:00 AM PKT).',
        });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', msg: friendlyMessage(err, 'Failed to reset operating hours.') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="px-6 pt-4 pb-1" aria-label="Shop Operating Hours Settings">
      <div
        className={`rounded-2xl border transition-colors ${
          isDark
            ? 'bg-slate-800/80 border-slate-700 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900 shadow-sm'
        }`}
      >
        {/* Summary Bar */}
        <div className="px-5 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3">
            <div className={`p-2 rounded-xl shrink-0 ${currentStatus.open ? 'bg-emerald-500/15 text-emerald-500' : 'bg-amber-500/15 text-amber-500'}`}>
              <Clock size={20} />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm sm:text-base font-bold tracking-tight">Shop Operating Hours</h2>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold uppercase tracking-wide border ${
                    currentStatus.open
                      ? isDark
                        ? 'bg-emerald-950/80 text-emerald-300 border-emerald-700/60'
                        : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : isDark
                        ? 'bg-amber-950/80 text-amber-300 border-amber-700/60'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {loading ? 'Loading...' : currentStatus.open ? 'Open Now (PKT)' : 'Closed (PKT)'}
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                    isDark ? 'bg-slate-700 text-slate-300' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {currentStatus.isOvernight ? 'Overnight Schedule' : 'Same-Day Schedule'}
                </span>
              </div>
              <p className={`text-xs sm:text-sm mt-0.5 ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                <span className="font-semibold">{currentStatus.hoursDisplay}</span> · Pakistan Standard Time (Asia/Karachi)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start md:self-auto">
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors border ${
                expanded
                  ? 'bg-primary text-white border-primary'
                  : isDark
                    ? 'bg-slate-700 hover:bg-slate-600 text-slate-100 border-slate-600'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-200'
              }`}
            >
              <span>{expanded ? 'Hide Hours Settings' : 'Configure Hours'}</span>
              {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>
          </div>
        </div>

        {/* Expandable Settings Panel */}
        {expanded && (
          <form
            onSubmit={handleSave}
            className={`px-5 pb-5 pt-4 border-t space-y-4 ${
              isDark ? 'border-slate-700/80 bg-slate-900/40' : 'border-slate-100 bg-slate-50/70'
            }`}
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
              <div>
                <label
                  htmlFor="shop-open-time"
                  className={`block text-xs font-bold uppercase tracking-wider mb-1.5 ${
                    isDark ? 'text-slate-300' : 'text-slate-700'
                  }`}
                >
                  Opening Time (PKT)
                </label>
                <input
                  id="shop-open-time"
                  type="time"
                  required
                  value={openTime}
                  onChange={(e) => {
                    setOpenTime(e.target.value);
                    setFeedback(null);
                  }}
                  className={`w-full rounded-xl px-3.5 py-2.5 text-sm font-mono font-semibold border outline-none focus:ring-2 focus:ring-primary/50 ${
                    isDark
                      ? 'bg-slate-900 border-slate-600 text-white'
                      : 'bg-white border-slate-300 text-slate-900'
                  }`}
                />
              </div>

              <div>
                <label
                  htmlFor="shop-close-time"
                  className={`block text-xs font-bold uppercase tracking-wider mb-1.5 ${
                    isDark ? 'text-slate-300' : 'text-slate-700'
                  }`}
                >
                  Closing Time (PKT)
                </label>
                <input
                  id="shop-close-time"
                  type="time"
                  required
                  value={closeTime}
                  onChange={(e) => {
                    setCloseTime(e.target.value);
                    setFeedback(null);
                  }}
                  className={`w-full rounded-xl px-3.5 py-2.5 text-sm font-mono font-semibold border outline-none focus:ring-2 focus:ring-primary/50 ${
                    isDark
                      ? 'bg-slate-900 border-slate-600 text-white'
                      : 'bg-white border-slate-300 text-slate-900'
                  }`}
                />
              </div>

              {/* Live Preview Box */}
              <div
                className={`rounded-xl px-3.5 py-2.5 border text-xs ${
                  !candidateCheck.ok
                    ? isDark
                      ? 'bg-red-950/50 border-red-700 text-red-200'
                      : 'bg-red-50 border-red-300 text-red-800'
                    : isDark
                      ? 'bg-slate-800 border-slate-600 text-slate-200'
                      : 'bg-white border-slate-200 text-slate-700'
                }`}
              >
                {!candidateCheck.ok ? (
                  <div className="flex items-center gap-2 font-semibold">
                    <AlertTriangle size={15} className="shrink-0" />
                    <span>{candidateCheck.error}</span>
                  </div>
                ) : (
                  <div className="space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold">Preview:</span>
                      <span className={`font-bold ${candidatePreviewStatus?.open ? 'text-emerald-500' : 'text-amber-500'}`}>
                        {candidatePreviewStatus?.open ? 'Would be OPEN now' : 'Would be CLOSED now'}
                      </span>
                    </div>
                    <p className="font-medium">
                      {candidatePreviewStatus?.hoursDisplay}
                      {isOvernightSchedule(candidateCheck.value) ? ' (wraps past midnight)' : ''}
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Quick Presets */}
            <div className="flex flex-wrap items-center gap-2">
              <span className={`text-xs font-semibold mr-1 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                Quick presets:
              </span>
              {PRESETS.map((preset) => {
                const active = openTime === preset.openTime && closeTime === preset.closeTime;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setOpenTime(preset.openTime);
                      setCloseTime(preset.closeTime);
                      setFeedback(null);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                      active
                        ? 'bg-primary/15 text-primary border-primary/50'
                        : isDark
                          ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                          : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            {feedback && (
              <div
                role="alert"
                className={`rounded-xl px-3.5 py-2.5 text-xs font-semibold flex items-center gap-2 border ${
                  feedback.type === 'success'
                    ? isDark
                      ? 'bg-emerald-950/60 border-emerald-700 text-emerald-200'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : isDark
                      ? 'bg-red-950/60 border-red-700 text-red-200'
                      : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                {feedback.type === 'success' ? (
                  <CheckCircle2 size={15} className="shrink-0" />
                ) : (
                  <AlertTriangle size={15} className="shrink-0" />
                )}
                <span>{feedback.msg}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                Changes apply immediately across the website, checkout, order validation, SEO schema, and AmirBot.
              </p>
              <div className="flex items-center gap-2">
                {!isDefaultSaved && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleResetDefault}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-colors disabled:opacity-50 ${
                      isDark
                        ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-600'
                        : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
                    }`}
                  >
                    <RotateCcw size={14} />
                    <span>Reset to 6 PM – 2 AM</span>
                  </button>
                )}
                <button
                  type="submit"
                  disabled={saving || !candidateCheck.ok || !isDirty}
                  className="bg-primary hover:bg-primary/90 disabled:opacity-50 text-white px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm transition-colors"
                >
                  {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                  <span>{saving ? 'Saving...' : 'Save Operating Hours'}</span>
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
