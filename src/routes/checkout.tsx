import { friendlyMessage } from '../lib/errors';
import { SHOP_PHONE_LOCAL, SHOP_WHATSAPP, SHOP_PAYMENT_VERIFICATION_NOTE } from '../lib/shop';
import React, { useState, useEffect, useRef } from 'react';
import { createFileRoute, useNavigate, Link } from '@tanstack/react-router';
import { reverseGeocodeFn, quoteDeliveryFn, refreshCartPricesFn } from '../lib/backendApi';
import { safeJson } from '../lib/storage';
import { seo } from '../lib/seo';
import { MapPin, ShoppingBag, ArrowRight, CheckCircle2, Clock } from 'lucide-react';
import { getCartSubtotal, lineTotal, getCartLineId, saveCart, getValidCompareAtPrice } from '../lib/cart';
import { resolveProductPhoto } from '../lib/photoCatalog';
import { useShopStatus } from '../hooks/useShopStatus';
import { useOrderDraft } from '../lib/orderDraft';
import { submitOrder } from '../lib/orderSubmit';
import { validateName, validatePhone, validateAddress, validateTid } from '../lib/orderValidation';
import type { CartItem } from '../types';

export const Route = createFileRoute('/checkout')({
  validateSearch: (search: Record<string, unknown>): { step?: number } => {
    const s = Number(search.step);
    return s ? { step: s } : {};
  },
  head: () => seo({ title: 'Checkout - Amir Fast Food', description: 'Complete your Amir Fast Food order.', path: '/checkout' }),
  component: CheckoutPage,
});

function CheckoutPage() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  const shopStatus = useShopStatus();
  const [draft, updateDraft, clearDraft] = useOrderDraft();

  const [step, setStep] = useState<number>(() => {
    if (search?.step === 2) return 2;
    if (draft.step >= 4) return 2;
    return 1;
  });

  const [successOrderId, setSuccessOrderId] = useState('');
  const [successTrackingToken, setSuccessTrackingToken] = useState('');
  const [priceNotice, setPriceNotice] = useState<{ oldSubtotal: number; newSubtotal: number; unavailableNames: string[]; updatedCart: CartItem[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const submittingRef = useRef(false);
  const quoteSeqRef = useRef(0);
  
  // Form State - Synchronized with Draft
  const [name, setName] = useState(draft.contact.name);
  const [phone, setPhone] = useState(draft.contact.phone);
  const [email, setEmail] = useState(draft.contact.email);
  const [address, setAddress] = useState(draft.delivery.address);
  const [paymentMethod, setPaymentMethod] = useState<'cod' | 'online_transfer'>(
    draft.payment.method || 'online_transfer'
  );
  const [trxId, setTrxId] = useState(draft.payment.trxId);
  const [consent, setConsent] = useState(false);
  const [lat, setLat] = useState<number | null>(draft.delivery.lat);
  const [lng, setLng] = useState<number | null>(draft.delivery.lng);

  const nameInputRef = useRef<HTMLInputElement>(null);
  const phoneInputRef = useRef<HTMLInputElement>(null);
  const addressInputRef = useRef<HTMLTextAreaElement>(null);
  const debounceTimerRef = useRef<any>(null);

  const saveToDraftDebounced = (patch: Parameters<typeof updateDraft>[0]) => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      updateDraft(patch);
    }, 200);
  };

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (step === 1) {
      if (!name.trim()) {
        nameInputRef.current?.focus();
      } else if (!phone.trim()) {
        phoneInputRef.current?.focus();
      } else if (!address.trim()) {
        addressInputRef.current?.focus();
      }
    }
  }, [step]);

  const handleNameChange = (val: string) => {
    setName(val);
    saveToDraftDebounced({ contact: { name: val } });
  };

  const handlePhoneChange = (val: string) => {
    setPhone(val);
    saveToDraftDebounced({ contact: { phone: val } });
  };

  const handleEmailChange = (val: string) => {
    setEmail(val);
    saveToDraftDebounced({ contact: { email: val } });
  };

  const handleAddressChange = (val: string) => {
    setAddress(val);
    saveToDraftDebounced({ delivery: { address: val, source: 'typed' } });
  };

  const handlePaymentMethodChange = (method: 'cod' | 'online_transfer') => {
    setPaymentMethod(method);
    updateDraft({ payment: { method, chosen: true } });
  };

  const handleTrxIdChange = (val: string) => {
    setTrxId(val);
    saveToDraftDebounced({ payment: { trxId: val } });
  };
  
  const [gettingLocation, setGettingLocation] = useState(false);
  const [locMsg, setLocMsg] = useState('');
  
  // Pricing State
  const [addressLocated, setAddressLocated] = useState(false);
  const [distanceKm, setDistanceKm] = useState(0);
  const [codFee, setCodFee] = useState(0);
  const [distanceFee, setDistanceFee] = useState(0);
  const [totalDeliveryFee, setTotalDeliveryFee] = useState(0);
  const [distanceError, setDistanceError] = useState('');

  // Real Cart State
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const subtotal = getCartSubtotal(cartItems);
  const total = subtotal + totalDeliveryFee;

  useEffect(() => {
    const savedCart = localStorage.getItem('cart');
    if (!savedCart) return;
    const initialCart = safeJson<CartItem[]>('cart', []);
    setCartItems(initialCart);
    if (initialCart.length === 0) return;

    refreshCartPricesFn({ data: { itemIds: initialCart.map(i => i.menu_item_id) } })
      .then((res: { items?: any[]; error?: string }) => {
        if (!res || !Array.isArray(res.items) || res.items.length === 0) return;
        const dbMap = new Map<string, any>(res.items.map((i: any) => [String(i.id), i] as const));
        const oldSub = getCartSubtotal(initialCart);
        const unavailableNames: string[] = [];
        let changed = false;

        const refreshedCart: CartItem[] = [];
        for (const c of initialCart) {
          const db = dbMap.get(c.menu_item_id);
          if (!db || !db.is_available) {
            unavailableNames.push(c.name);
            changed = true;
            continue;
          }
          const dbVariants: any[] = db.variants || [];
          const nextVariants = (c.variants || []).map(v => {
            const matched = dbVariants.find((dv: any) => dv.name === v.name);
            if (!matched) {
              changed = true;
              return v;
            }
            if (Number(matched.price) !== Number(v.price)) changed = true;
            return { name: matched.name, price: Number(matched.price) || 0 };
          });
          if (Math.round(Number(db.price)) !== Math.round(Number(c.price))) {
            changed = true;
          }
          refreshedCart.push({
            ...c,
            name: db.name,
            price: Math.round(Number(db.price)),
            original_price: getValidCompareAtPrice(db.price, db.original_price),
            variants: nextVariants,
          });
        }

        const newSub = getCartSubtotal(refreshedCart);
        if (changed && (oldSub !== newSub || unavailableNames.length > 0)) {
          setPriceNotice({ oldSubtotal: oldSub, newSubtotal: newSub, unavailableNames, updatedCart: refreshedCart });
        }
      })
      .catch(() => {});
  }, []);

  // Update quote when location or payment changes (guarded against stale responses)
  useEffect(() => {
    if (cartItems.length === 0) return;
    const seq = ++quoteSeqRef.current;

    quoteDeliveryFn({ data: { lat, lng, address, subtotal, paymentMethod } })
      .then(res => {
        if (seq !== quoteSeqRef.current) return;
        if (!res.ok) {
          setDistanceError(res.error || 'Delivery unavailable.');
          setTotalDeliveryFee(0);
          setAddressLocated(false);
        } else {
          setDistanceError('');
          setAddressLocated(Boolean((res as any).addressLocated));
          setDistanceKm(res.distanceKm || 0);
          setCodFee(res.codFee || 0);
          setDistanceFee(res.distanceFee || 0);
          setTotalDeliveryFee(res.totalDeliveryFee || 0);
        }
      })
      .catch(() => {
        if (seq !== quoteSeqRef.current) return;
        setDistanceError('Could not calculate delivery fee right now. Please try again.');
        setTotalDeliveryFee(0);
        setAddressLocated(false);
      });
  }, [lat, lng, address, subtotal, paymentMethod, cartItems.length]);

  const handleGetLocation = () => {
    if (!navigator.geolocation) {
      setError('Geolocation is not supported by your browser.');
      return;
    }
    setGettingLocation(true);
    setLocMsg('Finding your location...');
    setError('');
    
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const coords = pos.coords;
        setLat(coords.latitude);
        setLng(coords.longitude);
        
        if (coords.accuracy > 200) {
          setLocMsg('Location is approximate — please check the address.');
        } else {
          setLocMsg('Location pinned successfully.');
        }
        
        let resolvedAddr = '';
        try {
          const addr = await reverseGeocodeFn({ data: { lat: coords.latitude, lng: coords.longitude } });
          if (addr) {
            resolvedAddr = addr;
            setAddress(addr);
            setLocMsg('Address updated with pinned location.');
          } else {
             const fallback = `GPS location (${coords.latitude.toFixed(4)}, ${coords.longitude.toFixed(4)})`;
             if (!address) {
               resolvedAddr = fallback;
               setAddress(fallback);
             }
          }
        } catch(e) {
          const fallback = `GPS location (${coords.latitude.toFixed(4)}, ${coords.longitude.toFixed(4)})`;
          if (!address) {
            resolvedAddr = fallback;
            setAddress(fallback);
          }
        }
        
        updateDraft({
          delivery: {
            lat: coords.latitude,
            lng: coords.longitude,
            source: 'gps',
            ...(resolvedAddr ? { address: resolvedAddr } : {})
          }
        });
        
        setGettingLocation(false);
      },
      (err) => {
        setGettingLocation(false);
        setLocMsg('');
        if (err.code === err.PERMISSION_DENIED) {
           setError('Please enable location permissions in your browser/phone settings.');
        } else if (err.code === err.TIMEOUT) {
           setError('Location request timed out.');
        } else {
           setError('Failed to get location. Please type your address.');
        }
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  };

  const handleAcceptUpdatedPrices = () => {
    if (!priceNotice) return;
    saveCart(priceNotice.updatedCart);
    setCartItems(priceNotice.updatedCart);
    setPriceNotice(null);
    setError('');
  };

  const handlePlaceOrder = async () => {
    if (submittingRef.current) return;
    if (priceNotice) {
      setError('Menu prices or item availability changed. Please accept the updated cart total above before placing your order.');
      return;
    }

    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }

    if (cartItems.length === 0) {
      setError('Your cart is empty.');
      return;
    }

    submittingRef.current = true;
    setLoading(true);
    setError('');

    try {
      const currentDraft = {
        ...draft,
        contact: { name, phone, email },
        delivery: { address, lat, lng, source: draft.delivery.source },
        payment: { method: paymentMethod, chosen: true, trxId }
      };

      const res = await submitOrder(currentDraft, cartItems, { expectedSubtotal: subtotal });

      if (!res.success) {
        if (res.code === 'price_changed' && typeof res.currentSubtotal === 'number') {
          const synced: any = await refreshCartPricesFn({ data: { itemIds: cartItems.map(i => i.menu_item_id) } }).catch(() => null);
          const nextCart = synced?.items?.length
            ? cartItems.map(c => {
                const db = (synced.items as any[]).find((d: any) => d.id === c.menu_item_id);
                return db ? { ...c, price: Math.round(Number(db.price)), name: db.name } : c;
              })
            : cartItems;
          setPriceNotice({
            oldSubtotal: subtotal,
            newSubtotal: res.currentSubtotal,
            unavailableNames: [],
            updatedCart: nextCart,
          });
        }
        setError(res.error || 'Failed to place order.');
        return;
      }

      setSuccessOrderId(res.orderId || '');
      setSuccessTrackingToken(res.trackingToken || '');
      setStep(3);
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  const handleNext = () => {
    if (step === 1) {
      const nameVal = validateName(name);
      if (!nameVal.valid) return setError(nameVal.error || 'Please provide your name.');
      
      const phoneVal = validatePhone(phone);
      if (!phoneVal.valid) return setError(phoneVal.error || 'Please enter a valid Pakistani phone number.');
      
      const addrVal = validateAddress(address);
      if (!addrVal.valid) return setError(addrVal.error || 'Please provide your complete address.');
      
      if (distanceError) return setError(distanceError);

      updateDraft({
        step: 4,
        contact: { name: nameVal.normalized, phone: phoneVal.normalized, email: email.trim() },
        delivery: { address: addrVal.normalized, lat, lng }
      });
    }
    setError('');
    setStep(2);
  };

  return (
    <div className="container py-8 sm:py-12 max-w-6xl">
      <div className="mb-6 sm:mb-8">
        <span className="text-xs font-bold uppercase tracking-[0.18em] text-primary">
          Secure Ordering · Kakazai, Lahore
        </span>
        <h1 className="font-display text-3xl sm:text-4xl font-extrabold text-foreground tracking-tight mt-1">
          Checkout
        </h1>
      </div>

      {cartItems.length === 0 && step !== 3 ? (
        <div className="card-craft max-w-lg mx-auto text-center py-12 px-6 space-y-4">
          <div className="h-14 w-14 rounded-2xl bg-secondary border border-border flex items-center justify-center mx-auto text-primary">
            <ShoppingBag className="h-7 w-7" aria-hidden="true" />
          </div>
          <p className="font-display font-bold text-lg text-foreground">Your cart is empty</p>
          <p className="text-sm text-muted-foreground">Add items from the menu before proceeding to checkout.</p>
          <button
            type="button"
            onClick={() => navigate({ to: '/menu' })}
            className="btn-craft-primary h-11 px-7 text-sm"
          >
            <span>Browse Menu</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <div className={step === 3 ? 'max-w-2xl mx-auto' : 'grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start'}>
          <div className={step === 3 ? '' : 'lg:col-span-7'}>
            {step !== 3 && (
              <div className="mb-6 space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
                  <span className={step === 1 ? 'text-primary font-bold' : 'text-foreground'}>
                    1. Delivery Details
                  </span>
                  <span className={step === 2 ? 'text-primary font-bold' : ''}>
                    2. Payment &amp; Confirmation
                  </span>
                </div>
                <div className="flex gap-2">
                  <div className={`h-2 flex-1 rounded-full transition-colors ${step >= 1 ? 'bg-primary' : 'bg-secondary'}`} />
                  <div className={`h-2 flex-1 rounded-full transition-colors ${step >= 2 ? 'bg-primary' : 'bg-secondary'}`} />
                </div>
              </div>
            )}

            <div className="card-craft p-5 sm:p-7 md:p-8">
              {!shopStatus.open && (
                <div role="alert" className="mb-6 p-4 bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 rounded-2xl font-medium text-xs sm:text-sm leading-relaxed">
                  {shopStatus.closedMessage}
                </div>
              )}
              {shopStatus.deviceDailyRemaining === 0 && (
                <div role="alert" className="mb-6 p-4 bg-destructive/10 border border-destructive/25 text-destructive rounded-2xl font-medium text-sm leading-relaxed">
                  Daily order limit reached ({shopStatus.deviceDailyLimit || 20} orders per device per day). Resets {shopStatus.deviceResetLabel || 'at 12:00 AM PKT'}. Need a bulk order? Call us on {SHOP_PHONE_LOCAL}.
                </div>
              )}
              {error && (
                <div className="mb-6 p-4 bg-destructive/10 text-destructive rounded-xl font-medium text-sm border border-destructive/25">
                  {error}
                </div>
              )}
              {priceNotice && step !== 3 && (
                <div role="alert" className="mb-6 p-4 bg-amber-500/10 border-2 border-amber-500/50 rounded-xl text-foreground text-sm space-y-2">
                  <p className="font-bold">Menu Price / Availability Update</p>
                  <p className="text-muted-foreground">
                    Item subtotal updated from <span className="price-num line-through">PKR {priceNotice.oldSubtotal}</span> to <strong className="price-num text-foreground">PKR {priceNotice.newSubtotal}</strong>.
                    {priceNotice.unavailableNames.length > 0 && ` Unavailable items removed: ${priceNotice.unavailableNames.join(', ')}.`}
                  </p>
                  <button
                    type="button"
                    onClick={handleAcceptUpdatedPrices}
                    className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs transition-colors"
                  >
                    Accept Updated Total (PKR {priceNotice.newSubtotal})
                  </button>
                </div>
              )}

              {step === 1 && (
                <section className="animate-in fade-in slide-in-from-bottom-4">
                  <h2 className="font-display text-xl font-bold text-foreground mb-5">Delivery Details</h2>

                  <input type="text" id="website_honeypot" name="website_url_hp" className="sr-only" tabIndex={-1} autoComplete="off" aria-hidden="true" />

                  <div className="space-y-4">
                    <div>
                      <label htmlFor="checkout-name" className="block text-sm font-semibold text-foreground mb-1.5">Full Name *</label>
                      <input
                        ref={nameInputRef}
                        id="checkout-name"
                        name="name"
                        type="text"
                        autoComplete="name"
                        value={name} onChange={e => handleNameChange(e.target.value)}
                        className="input-craft"
                        placeholder="Amir Khan"
                        required
                      />
                    </div>

                    <div>
                      <label htmlFor="checkout-phone" className="block text-sm font-semibold text-foreground mb-1.5">Phone Number *</label>
                      <input
                        ref={phoneInputRef}
                        id="checkout-phone"
                        name="phone"
                        type="tel"
                        autoComplete="tel"
                        value={phone} onChange={e => handlePhoneChange(e.target.value)}
                        className="input-craft price-num"
                        placeholder="0300 1234567"
                        required
                      />
                    </div>

                    <div>
                      <label htmlFor="checkout-email" className="block text-sm font-semibold text-foreground mb-1.5">Email (Optional)</label>
                      <input
                        id="checkout-email"
                        name="email"
                        type="email"
                        autoComplete="email"
                        value={email} onChange={e => handleEmailChange(e.target.value)}
                        className="input-craft"
                        placeholder="amir@example.com"
                      />
                    </div>

                    <div>
                      <label htmlFor="checkout-address" className="block text-sm font-semibold text-foreground mb-1.5">Complete Address *</label>
                      <textarea
                        ref={addressInputRef}
                        id="checkout-address"
                        name="address"
                        autoComplete="street-address"
                        value={address} onChange={e => handleAddressChange(e.target.value)}
                        rows={3}
                        className="input-craft resize-none"
                        placeholder="House, Street, Area, Lahore"
                        required
                      />
                      <button
                        type="button"
                        onClick={handleGetLocation}
                        disabled={gettingLocation}
                        className="mt-2.5 text-sm text-primary font-semibold inline-flex items-center gap-1.5 hover:underline disabled:opacity-60"
                      >
                        <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{gettingLocation ? 'Finding...' : 'Use my current location'}</span>
                      </button>
                      {locMsg && <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-1.5 font-medium">{locMsg}</p>}
                      {distanceKm > 0 && (
                        <p className="text-xs text-muted-foreground mt-2 inline-flex items-center gap-1.5">
                          <MapPin className="h-3.5 w-3.5 text-primary shrink-0" aria-hidden="true" />
                          <span className="price-num">
                            Location pinned · about {distanceKm.toFixed(1)} km from the shop · delivery fee PKR {totalDeliveryFee}
                          </span>
                        </p>
                      )}
                      <p className="text-xs text-muted-foreground mt-1.5">
                        Please add your house/shop number and a nearby landmark so the rider finds you quickly.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleNext}
                    disabled={!!distanceError}
                    className="btn-craft-primary w-full mt-7 h-12 sm:h-13 text-sm sm:text-base rounded-xl"
                  >
                    <span>Continue to Payment</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </section>
              )}

              {step === 2 && (
                <section className="animate-in fade-in slide-in-from-right-8">
                  <h2 className="font-display text-xl font-bold text-foreground mb-5">Payment &amp; Summary</h2>

                  <div className="bg-secondary/60 rounded-2xl p-4 mb-6 border border-border space-y-2.5 text-sm lg:hidden">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Subtotal</span>
                      <span className="price-num font-bold text-foreground">PKR {subtotal.toLocaleString()}</span>
                    </div>
                    {(() => {
                      const itemSavings = cartItems.reduce((sum, ci) => {
                        const comp = getValidCompareAtPrice(ci.price, ci.original_price);
                        return comp ? sum + (comp - Number(ci.price)) * (ci.quantity || 1) : sum;
                      }, 0);
                      return itemSavings > 0 ? (
                        <div className="flex justify-between text-xs font-bold text-emerald-700 dark:text-emerald-400">
                          <span>Compare-at Price Savings</span>
                          <span className="price-num">-PKR {itemSavings.toLocaleString()}</span>
                        </div>
                      ) : null;
                    })()}
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Delivery</span>
                      <span className="price-num font-bold text-foreground">
                        {!addressLocated
                          ? (codFee > 0 ? `PKR ${codFee} (+ distance if >5 km)` : 'Calculated when located')
                          : (totalDeliveryFee === 0 ? 'FREE' : `PKR ${totalDeliveryFee}`)}
                      </span>
                    </div>
                    {distanceFee > 0 && (
                      <div className="flex justify-between text-xs text-muted-foreground pl-3">
                        <span>Distance Fee</span>
                        <span className="price-num">PKR {distanceFee}</span>
                      </div>
                    )}
                    {codFee > 0 && (
                      <div className="flex justify-between text-xs text-muted-foreground pl-3">
                        <span>COD Fee</span>
                        <span className="price-num">PKR {codFee}</span>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-border pt-3 mt-2 text-lg">
                      <span className="font-display font-extrabold text-foreground">Total</span>
                      <span className="price-num font-display font-extrabold text-primary">PKR {total.toLocaleString()}</span>
                    </div>
                  </div>

                  <div className="space-y-3.5 mb-6">
                    <label className={`flex items-start gap-3.5 p-4 rounded-2xl border cursor-pointer transition-colors ${paymentMethod === 'online_transfer' ? 'border-primary bg-primary/5' : 'border-border hover:bg-secondary/50'}`}>
                      <input
                        type="radio"
                        name="payment"
                        value="online_transfer"
                        checked={paymentMethod === 'online_transfer'}
                        onChange={() => handlePaymentMethodChange('online_transfer')}
                        className="mt-0.5 w-4 h-4 accent-primary flex-shrink-0"
                      />
                      <div>
                        <p className="font-bold text-foreground text-sm sm:text-base">Bank Transfer / EasyPaisa</p>
                        <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                          Send the total amount by EasyPaisa / JazzCash to <strong className="price-num text-foreground">{SHOP_PHONE_LOCAL}</strong>, then enter your Transaction ID (TID) below. Questions?{' '}
                          <a href={`https://wa.me/${SHOP_WHATSAPP}`} target="_blank" rel="noopener noreferrer" aria-label="Chat with us on WhatsApp" className="text-primary font-semibold hover:underline">
                            WhatsApp us on the same number.
                          </a>
                        </p>
                      </div>
                    </label>

                    <label className={`flex items-start gap-3.5 p-4 rounded-2xl border cursor-pointer transition-colors ${paymentMethod === 'cod' ? 'border-primary bg-primary/5' : 'border-border hover:bg-secondary/50'}`}>
                      <input
                        type="radio"
                        name="payment"
                        value="cod"
                        checked={paymentMethod === 'cod'}
                        onChange={() => handlePaymentMethodChange('cod')}
                        className="mt-0.5 w-4 h-4 accent-primary flex-shrink-0"
                      />
                      <div>
                        <p className="font-bold text-foreground text-sm sm:text-base">Cash on Delivery</p>
                        <p className="text-xs text-muted-foreground mt-1">+PKR 100 COD fee for orders under PKR 1,000</p>
                      </div>
                    </label>
                  </div>

                  {paymentMethod === 'online_transfer' && (
                    <div className="mb-6 animate-in fade-in zoom-in-95">
                      <label htmlFor="checkout-trxid" className="block text-sm font-semibold text-foreground mb-1.5">Transaction ID (TID) *</label>
                      <input
                        id="checkout-trxid"
                        name="trxId"
                        type="text"
                        value={trxId} onChange={e => handleTrxIdChange(e.target.value)}
                        className="input-craft font-mono"
                        placeholder="e.g. 123456789012"
                      />
                      <p className="text-xs text-muted-foreground mt-2">{SHOP_PAYMENT_VERIFICATION_NOTE}</p>
                    </div>
                  )}

                  <label className="flex items-start gap-3 mb-6 p-4 bg-destructive/5 text-foreground border border-destructive/25 rounded-2xl cursor-pointer">
                    <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 w-4 h-4 accent-primary rounded flex-shrink-0" />
                    <span className="text-xs sm:text-sm font-medium leading-relaxed">
                      Orders can be cancelled on the tracking page only while status is &ldquo;Order Received&rdquo; (before kitchen preparation starts). Once preparation begins, online cancellation closes. I agree and wish to place my order.
                    </span>
                  </label>

                  <div className="flex gap-3 pt-5 mt-5 border-t border-border">
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="btn-craft-secondary w-1/3 h-12 text-sm rounded-xl"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      onClick={handlePlaceOrder}
                      disabled={loading || !consent || !shopStatus.open || Boolean(priceNotice)}
                      className="btn-craft-primary w-2/3 h-12 text-sm sm:text-base rounded-xl"
                    >
                      {loading ? 'Processing...' : !shopStatus.open ? 'Closed right now' : priceNotice ? 'Accept Updated Total First' : 'Place Order'}
                    </button>
                  </div>
                </section>
              )}

              {step === 3 && (
                <section className="animate-in fade-in zoom-in-95 text-center py-6">
                  {paymentMethod === 'online_transfer' ? (
                    <>
                      <div className="w-16 h-16 bg-amber-500/15 border border-amber-500/25 rounded-2xl flex items-center justify-center mx-auto mb-5">
                        <Clock className="w-8 h-8 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                      </div>
                      <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-foreground mb-3">
                        Payment Verification Pending
                      </h2>
                      <p className="text-muted-foreground mb-6 text-sm sm:text-base max-w-md mx-auto">
                        We have received your order details. Our team is checking your transaction. Your order will be accepted once payment is verified.
                      </p>

                      <div className="bg-amber-500/10 border border-amber-500/25 p-5 rounded-2xl text-left max-w-md mx-auto mb-6 text-sm space-y-2">
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Order ID:</span>
                          <span className="font-mono font-bold text-foreground">#{successOrderId.slice(0, 8).toUpperCase()}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Payment Method:</span>
                          <span className="font-semibold text-foreground">Online Transfer</span>
                        </div>
                        {trxId && (
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">Transaction ID:</span>
                            <span className="font-mono font-bold text-foreground">{trxId}</span>
                          </div>
                        )}
                        <p className="text-xs text-amber-900 dark:text-amber-200 font-medium pt-2 border-t border-amber-500/25">
                          Please do not submit the same order again while it is under review.
                        </p>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="w-16 h-16 bg-emerald-500/15 border border-emerald-500/25 rounded-2xl flex items-center justify-center mx-auto mb-5">
                        <CheckCircle2 className="w-8 h-8 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                      </div>
                      <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-foreground mb-3">
                        Order Placed!
                      </h2>
                      <p className="text-muted-foreground mb-7 text-base">
                        Your order <strong className="font-mono text-foreground">#{successOrderId.slice(0, 8).toUpperCase()}</strong> has been sent to the kitchen.
                      </p>
                    </>
                  )}

                  <div className="bg-secondary/60 p-5 rounded-2xl border border-border mb-7 max-w-md mx-auto">
                    <p className="font-semibold text-foreground text-sm mb-2">Permanent Tracking Link:</p>
                    <Link
                      to="/orders/$orderId"
                      params={{ orderId: successOrderId }}
                      search={successTrackingToken ? { t: successTrackingToken } : {}}
                      className="text-primary hover:underline font-mono text-xs sm:text-sm break-all"
                    >
                      {`${typeof window !== 'undefined' ? window.location.origin : ''}/orders/${successOrderId}${successTrackingToken ? `?t=${successTrackingToken}` : ''}`}
                    </Link>
                    <p className="text-xs text-muted-foreground mt-3">
                      Save this private link to track your order status with live updates.
                    </p>
                  </div>

                  <Link
                    to="/orders/$orderId"
                    params={{ orderId: successOrderId }}
                    search={successTrackingToken ? { t: successTrackingToken } : {}}
                    className="btn-craft-primary w-full max-w-md h-12 text-base rounded-xl mb-2"
                  >
                    <span>Track My Order Now</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </section>
              )}
            </div>
          </div>

          {/* Sticky Desktop Order Summary Sidebar (Step 1 & Step 2) */}
          {step !== 3 && (
            <aside className="hidden lg:block lg:col-span-5 lg:sticky lg:top-24 card-craft p-6 space-y-5">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-bold text-foreground">Order Summary</h2>
                <span className="price-num text-xs font-semibold text-muted-foreground">
                  {cartItems.reduce((s, i) => s + (i.quantity || 1), 0)} items
                </span>
              </div>

              <div className="max-h-72 overflow-y-auto pr-1 space-y-3">
                {cartItems.map((ci) => {
                  const photo = resolveProductPhoto(ci);
                  const key = getCartLineId(ci.menu_item_id, ci.variants || []);
                  return (
                    <div key={key} className="flex items-center gap-3 pb-3 border-b border-border/60 last:border-b-0 last:pb-0">
                      <div className="h-12 w-12 rounded-xl overflow-hidden bg-secondary border border-border/60 shrink-0">
                        <img
                          src={photo.src}
                          alt={ci.name}
                          className={`w-full h-full ${photo.fit === 'contain' ? 'object-contain p-1' : 'object-cover'}`}
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-foreground truncate">{ci.name}</p>
                        <p className="price-num text-xs text-muted-foreground">
                          Qty {ci.quantity}
                          {ci.variants && ci.variants.length > 0 ? ` · ${ci.variants.map(v => v.name).join(', ')}` : ''}
                        </p>
                      </div>
                      <span className="price-num text-sm font-bold text-foreground whitespace-nowrap">
                        PKR {lineTotal(ci).toLocaleString()}
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className="pt-4 border-t border-border space-y-2 text-sm">
                <div className="flex justify-between text-muted-foreground">
                  <span>Subtotal</span>
                  <span className="price-num font-semibold text-foreground">PKR {subtotal.toLocaleString()}</span>
                </div>
                <div className="flex justify-between text-muted-foreground">
                  <span>Delivery &amp; fees</span>
                  <span className="price-num font-semibold text-foreground">
                    {!addressLocated
                      ? (codFee > 0 ? `PKR ${codFee}+` : 'Calculated at pin')
                      : (totalDeliveryFee === 0 ? 'FREE' : `PKR ${totalDeliveryFee}`)}
                  </span>
                </div>
                {distanceFee > 0 && (
                  <div className="flex justify-between text-xs text-muted-foreground pl-3">
                    <span>Distance fee</span>
                    <span className="price-num">PKR {distanceFee}</span>
                  </div>
                )}
                {codFee > 0 && (
                  <div className="flex justify-between text-xs text-muted-foreground pl-3">
                    <span>COD fee</span>
                    <span className="price-num">PKR {codFee}</span>
                  </div>
                )}
                <div className="flex justify-between items-baseline pt-3 border-t border-border">
                  <span className="font-display font-bold text-base text-foreground">Total Payable</span>
                  <span className="price-num font-display font-extrabold text-xl text-primary">
                    PKR {total.toLocaleString()}
                  </span>
                </div>
              </div>
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
