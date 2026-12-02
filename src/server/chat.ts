import crypto from 'crypto';
import { createServerFn } from '@tanstack/react-start';
import {
  getRequestHeader,
  getRequestHost,
  getRequestProtocol,
} from '@tanstack/react-start/server';
import {
  SHOP_ADDRESS,
  SHOP_CANCELLATION_POLICY,
  SHOP_COD_FEE,
  SHOP_COD_THRESHOLD,
  SHOP_DELIVERY_FEE_PER_KM,
  SHOP_DELIVERY_MAX_KM,
  SHOP_DELIVERY_RADIUS_FREE_KM,
  SHOP_HOURS_DISPLAY,
  SHOP_PHONE_LOCAL,
  getShopStatus,
} from '../lib/shop';
import { getSupabaseServer } from '../lib/supabase';
import { isDealOrHasVariants } from '../lib/variants';
import { getClientIp, timingSafeCompare } from './auth';
import { checkRateLimit } from './rateLimit';

type MenuRow = {
  id: string;
  name: string;
  price: number;
  is_available: boolean;
  variants: any[];
  image_url: string;
  category_id?: string;
  description?: string;
};

type CategoryRow = {
  id: string;
  name: string;
  slug?: string;
  sort_order?: number;
};

let cachedMenu: MenuRow[] = [];
let cachedCategories: CategoryRow[] = [];
let cachedMenuTime = 0;

export function invalidateAmirBotMenuCache() {
  cachedMenuTime = 0;
}

async function refreshMenuCache() {
  if (Date.now() - cachedMenuTime > 30000 || cachedMenu.length === 0) {
    const supabase = getSupabaseServer();
    const [{ data: menuItems }, { data: cats }, { data: archivedRow }] = await Promise.all([
      supabase
        .from('menu_items')
        .select('id, name, price, is_available, category_id, description, variants, image_url'),
      supabase
        .from('categories')
        .select('id, name, slug, sort_order')
        .order('sort_order', { ascending: true }),
      supabase
        .from('restaurant_knowledge')
        .select('content')
        .eq('title', 'archived_menu_item_ids')
        .maybeSingle(),
    ]);
    let archivedSet = new Set<string>();
    if (archivedRow?.content) {
      try {
        const parsed = JSON.parse(archivedRow.content);
        if (Array.isArray(parsed)) archivedSet = new Set(parsed.map(String));
      } catch { /* ignore invalid archive metadata */ }
    }
    cachedMenu = ((menuItems || []) as MenuRow[]).filter(i => !archivedSet.has(i.id));
    cachedCategories = (cats || []) as CategoryRow[];
    cachedMenuTime = Date.now();
  }
}

type BotCartItemInput = {
  menu_item_id: string;
  name?: string;
  variants?: string[];
  quantity?: number;
};

function normalizeVariantNames(names?: string[] | null): string[] {
  return (names || [])
    .map(n => String(n || '').trim().toLowerCase())
    .filter(Boolean)
    .sort();
}

function buildCartTargetedAction(
  type: 'SET_QTY' | 'REMOVE_ITEM',
  idOrName: string,
  qty: number | undefined,
  rawVariantStr: string,
  cartItems?: BotCartItemInput[]
) {
  let item = cachedMenu.find(m => m.id === idOrName);
  if (!item) {
    item = cachedMenu.find(m => m.name.toLowerCase() === idOrName.toLowerCase());
  }
  if (!item) {
    item = cachedMenu.find(m => m.name.toLowerCase().includes(idOrName.toLowerCase()));
  }
  const resolvedId = item ? item.id : idOrName;
  const requestedVariantNames = rawVariantStr
    ? rawVariantStr.split(',').map(s => s.trim()).filter(Boolean)
    : [];

  const dbVariants: { name: string; price: number }[] = Array.isArray(item?.variants) ? item!.variants : [];
  const toVariantObjects = (names: string[]) =>
    names.map(name => {
      const dbMatch = dbVariants.find(v => v.name.toLowerCase() === name.toLowerCase());
      return dbMatch ? { name: dbMatch.name, price: Number(dbMatch.price) || 0 } : { name, price: 0 };
    });

  if (Array.isArray(cartItems)) {
    const cartMatches = cartItems.filter(
      c =>
        c.menu_item_id === resolvedId ||
        (!item && c.name && c.name.toLowerCase().includes(idOrName.toLowerCase()))
    );
    if (cartMatches.length === 0) {
      return {
        type: 'INVALID_CART_TARGET',
        message: `"${item?.name || idOrName}" is not currently in your cart.`,
      };
    }

    const effectiveId = cartMatches[0].menu_item_id || resolvedId;

    if (requestedVariantNames.length > 0) {
      const targetNorm = normalizeVariantNames(requestedVariantNames);
      const exactMatch = cartMatches.find(
        c => JSON.stringify(normalizeVariantNames(c.variants)) === JSON.stringify(targetNorm)
      );
      if (!exactMatch) {
        const availableDesc = cartMatches
          .map(c => (c.variants && c.variants.length > 0 ? c.variants.join(', ') : 'Standard'))
          .join(' | ');
        return {
          type: 'INVALID_CART_TARGET',
          message: `No "${item?.name || cartMatches[0].name || idOrName}" with (${requestedVariantNames.join(', ')}) was found in your cart. Current cart options: ${availableDesc}.`,
        };
      }
      return {
        type,
        menu_item_id: effectiveId,
        name: item ? item.name : (cartMatches[0].name || idOrName),
        ...(qty !== undefined ? { qty } : {}),
        variants: toVariantObjects(exactMatch.variants || []),
      };
    }

    if (cartMatches.length > 1) {
      return {
        type,
        menu_item_id: effectiveId,
        name: item ? item.name : (cartMatches[0].name || idOrName),
        ...(qty !== undefined ? { qty } : {}),
        ambiguous: true,
        options: cartMatches.map(c => (c.variants && c.variants.length > 0 ? c.variants.join(', ') : 'Standard')),
      };
    }

    return {
      type,
      menu_item_id: effectiveId,
      name: item ? item.name : (cartMatches[0].name || idOrName),
      ...(qty !== undefined ? { qty } : {}),
      variants: toVariantObjects(cartMatches[0].variants || []),
    };
  }

  return {
    type,
    menu_item_id: resolvedId,
    name: item ? item.name : idOrName,
    ...(qty !== undefined ? { qty } : {}),
    ...(requestedVariantNames.length > 0 ? { variants: toVariantObjects(requestedVariantNames) } : {}),
  };
}

/**
 * Authoritatively verify Python-returned actions against live Supabase menu & customer cart.
 * Guarantees the UI never receives invented items, altered prices, out-of-stock proposals, or invalid mutations.
 */
function validatePythonActions(rawActions: any[], cartItems?: BotCartItemInput[]): any[] {
  if (!Array.isArray(rawActions)) return [];
  const validated: any[] = [];

  for (const act of rawActions.slice(0, 6)) {
    if (!act || typeof act !== 'object') continue;
    const type = String(act.type || '');

    if (type === 'PROPOSE_ADD' || type === 'ADD_ITEM') {
      const id = String(act.menu_item_id || '');
      const name = String(act.name || '');
      const item =
        cachedMenu.find(m => m.id === id) ||
        cachedMenu.find(m => m.name.toLowerCase() === name.toLowerCase());
      if (!item || !item.is_available) {
        continue;
      }
      const rawQty = Number(act.qty ?? 1);
      const validQty = Number.isFinite(rawQty) ? Math.min(20, Math.max(1, Math.round(rawQty))) : 1;
      validated.push({
        type: 'PROPOSE_ADD',
        menu_item_id: item.id,
        name: item.name,
        price: item.price,
        image_url: item.image_url || '/placeholder.webp',
        category_id: item.category_id,
        availableVariants: Array.isArray(item.variants) ? item.variants : [],
        variants: [],
        qty: validQty,
        hasVariants: isDealOrHasVariants(item),
      });
    } else if (type === 'SET_QTY') {
      const rawQty = Number(act.qty ?? 1);
      const validQty = Number.isFinite(rawQty) ? Math.min(20, Math.max(1, Math.round(rawQty))) : 1;
      const varNames = Array.isArray(act.variants)
        ? act.variants.map((v: any) => (typeof v === 'string' ? v : String(v?.name || ''))).filter(Boolean).join(',')
        : '';
      validated.push(
        buildCartTargetedAction(
          'SET_QTY',
          String(act.menu_item_id || act.name || ''),
          validQty,
          varNames,
          cartItems
        )
      );
    } else if (type === 'REMOVE_ITEM') {
      const varNames = Array.isArray(act.variants)
        ? act.variants.map((v: any) => (typeof v === 'string' ? v : String(v?.name || ''))).filter(Boolean).join(',')
        : '';
      validated.push(
        buildCartTargetedAction(
          'REMOVE_ITEM',
          String(act.menu_item_id || act.name || ''),
          undefined,
          varNames,
          cartItems
        )
      );
    } else if (type === 'CLEAR_CART' || type === 'SHOW_CART' || type === 'TRACK_ORDER') {
      validated.push({ type });
    } else if (type === 'GO_STEP') {
      const stepNum = parseInt(String(act.step ?? '2'), 10);
      validated.push({
        type: 'GO_STEP',
        step: isNaN(stepNum) ? 2 : Math.min(6, Math.max(1, stepNum)),
      });
    } else if (type === 'OPEN_MENU' && act.payload) {
      validated.push({ type: 'OPEN_MENU', payload: String(act.payload).slice(0, 64) });
    } else if (type === 'INVALID_CART_TARGET' && act.message) {
      validated.push({ type: 'INVALID_CART_TARGET', message: String(act.message).slice(0, 300) });
    }
  }

  return validated;
}

function resolvePythonEndpoint(): { url: string; forwardHeaders: Record<string, string> } {
  const forwardHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  const internalSecret = (process.env.AMIRBOT_INTERNAL_SECRET || '').trim();
  if (internalSecret) {
    forwardHeaders['X-AmirBot-Internal-Secret'] = internalSecret;
  }

  const bypassSecret = (process.env.VERCEL_AUTOMATION_BYPASS_SECRET || '').trim();
  if (bypassSecret) {
    forwardHeaders['x-vercel-protection-bypass'] = bypassSecret;
  }

  try {
    const reqCookie = getRequestHeader('cookie');
    if (reqCookie) {
      forwardHeaders['cookie'] = reqCookie;
    }
  } catch { /* ignore when invoked outside HTTP request context */ }

  const explicit = (process.env.AMIRBOT_PY_URL || '').trim().replace(/\/+$/, '');
  if (explicit) {
    const url = explicit.endsWith('/chat') ? explicit : `${explicit}/api/py/chat`;
    return { url, forwardHeaders };
  }

  try {
    const host = (getRequestHost({ xForwardedHost: true }) || '').trim();
    const proto = (getRequestProtocol({ xForwardedProto: true }) || 'https').trim();
    if (host && !host.startsWith('localhost:') && !host.startsWith('127.0.0.1:')) {
      return { url: `${proto}://${host}/api/py/chat`, forwardHeaders };
    }
  } catch { /* fallback below */ }

  if (process.env.VERCEL_URL) {
    return { url: `https://${process.env.VERCEL_URL}/api/py/chat`, forwardHeaders };
  }

  return { url: 'http://127.0.0.1:8000/api/py/chat', forwardHeaders };
}

export const chatWithAmirBot = createServerFn({ method: 'POST' })
  .validator((d: {
    text: string,
    sessionId?: string,
    history?: { role: 'user' | 'assistant', content: string }[],
    cartSummary?: string,
    cartItems?: BotCartItemInput[],
    activeOrderId?: string,
    activeOrderTrackingToken?: string,
    flowContext?: {
      step?: number,
      stepName?: string,
      itemCount?: number,
      hasName?: boolean,
      hasPhone?: boolean,
      hasAddress?: boolean,
      hasLocationPin?: boolean,
      paymentMethod?: string | null,
      subtotal?: number,
      total?: number,
      shopOpen?: boolean,
    }
  }) => d)
  .handler(async ({ data }) => {
    const ip = getClientIp();
    if (!(await checkRateLimit(ip, 'chat', 20, 300000))) {
      return { reply: 'You are sending messages too fast. Please wait a few minutes and try again.', actions: [] };
    }

    const trimmedText = data.text?.trim() || '';
    if (trimmedText.length < 1 || trimmedText.length > 500) {
      return { reply: 'Your message must be between 1 and 500 characters.', actions: [] };
    }

    const rawSessionId = String(data.sessionId || '').trim();
    const safeSessionId = /^[a-zA-Z0-9_-]{1,80}$/.test(rawSessionId)
      ? rawSessionId
      : `sess_${crypto.createHash('sha256').update(ip).digest('hex').slice(0, 16)}`;

    const safeHistory = (data.history || [])
      .filter(m => m.role === 'user' || m.role === 'assistant')
      .slice(-10)
      .map(m => ({ role: m.role as 'user' | 'assistant', content: m.content.substring(0, 500) }));

    // Fast deterministic shortcuts (zero Python hop needed)
    const inputLower = trimmedText.toLowerCase();
    if (inputLower === 'where are you' || inputLower === 'location' || inputLower === 'where is the shop') {
      return {
        reply: `We are located at ${SHOP_ADDRESS}. Drop by or order online!`,
        actions: [],
      };
    }
    if (inputLower === 'delivery fee' || inputLower === 'delivery charges' || inputLower === 'kitna delivery charge?') {
      return {
        reply: `Free delivery within ${SHOP_DELIVERY_RADIUS_FREE_KM} km. Beyond ${SHOP_DELIVERY_RADIUS_FREE_KM} km, delivery is PKR ${SHOP_DELIVERY_FEE_PER_KM} per extra km up to ${SHOP_DELIVERY_MAX_KM} km max. Cash on Delivery orders under PKR ${SHOP_COD_THRESHOLD} have a PKR ${SHOP_COD_FEE} COD fee.`,
        actions: [],
      };
    }
    if (
      inputLower === 'terms' ||
      inputLower === 'terms and conditions' ||
      inputLower === 'policy' ||
      inputLower === 'cancellation policy' ||
      inputLower === 'rules'
    ) {
      return {
        reply: `Operating hours: ${SHOP_HOURS_DISPLAY} PKT. Free delivery within ${SHOP_DELIVERY_RADIUS_FREE_KM} km, then PKR ${SHOP_DELIVERY_FEE_PER_KM}/km up to ${SHOP_DELIVERY_MAX_KM} km max. ${SHOP_CANCELLATION_POLICY} Full terms: /terms`,
        actions: [],
      };
    }
    if (
      inputLower === 'checkout' ||
      inputLower === 'proceed to checkout' ||
      inputLower === 'go to checkout' ||
      inputLower === 'place order' ||
      inputLower === 'proceed'
    ) {
      const currentShop = getShopStatus();
      if (!currentShop.open) {
        return {
          reply: `We're closed right now! Ordering is available daily from ${currentShop.opensAtLabel} to ${currentShop.closesAtLabel} (Pakistan Time). Please come back when we open!`,
          actions: [],
        };
      }
      return {
        reply: "Let's complete your order right here! Please enter your contact details.",
        actions: [{ type: 'GO_STEP', step: 2 }],
      };
    }

    await refreshMenuCache();

    // Generic drinks inquiry disambiguation
    const isGenericDrinkRequest = (
      inputLower === 'drink' ||
      inputLower === 'drinks' ||
      inputLower === 'cold drink' ||
      inputLower === 'cold drinks' ||
      inputLower === 'add a drink' ||
      inputLower === 'add drink' ||
      inputLower === 'give me a drink' ||
      inputLower === 'i want a drink' ||
      inputLower === 'beverage' ||
      inputLower === 'beverages'
    );
    if (isGenericDrinkRequest) {
      const drinks = cachedMenu.filter(
        m => (m.category_id === 'cat_drinks' || m.name.toLowerCase().includes('coke') || m.name.toLowerCase().includes('water')) && m.is_available
      );
      if (drinks.length > 0) {
        const listStr = drinks.map(d => `${d.name} (PKR ${d.price})`).join(', ');
        return {
          reply: `We have the following drinks available: ${listStr}. Which one would you like me to add?`,
          actions: [],
        };
      }
    }

    // Privileged Active Order Verification remains strictly inside trusted Node.js backend (zero SUPABASE_SERVICE_ROLE_KEY in Python)
    let authorizedOrder: {
      status?: string;
      payment_method?: string;
      payment_review_status?: string;
      payment_verified_at?: string | null;
      rider_name?: string | null;
      cancel_reason?: string | null;
    } | null = null;

    if (data.activeOrderId && data.activeOrderTrackingToken) {
      try {
        const supabase = getSupabaseServer();
        const providedHash = crypto
          .createHash('sha256')
          .update(String(data.activeOrderTrackingToken).trim())
          .digest('hex');
        const { data: order } = await supabase
          .from('orders')
          .select('status, payment_method, payment_review_status, payment_verified_at, rider_name, cancel_reason, tracking_token_hash, cancellation_token_hash')
          .eq('id', data.activeOrderId)
          .maybeSingle();

        const isAuthorized = Boolean(
          order && (
            (order.tracking_token_hash && timingSafeCompare(providedHash, String(order.tracking_token_hash))) ||
            (order.cancellation_token_hash && timingSafeCompare(providedHash, String(order.cancellation_token_hash)))
          )
        );
        if (order && isAuthorized) {
          authorizedOrder = {
            status: order.status,
            payment_method: order.payment_method,
            payment_review_status: order.payment_review_status,
            payment_verified_at: order.payment_verified_at,
            rider_name: order.rider_name,
            cancel_reason: order.cancel_reason,
          };
        }
      } catch { /* ignore */ }
    }

    const { url, forwardHeaders } = resolvePythonEndpoint();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8500);

    try {
      const pyRes = await fetch(url, {
        method: 'POST',
        headers: forwardHeaders,
        signal: controller.signal,
        body: JSON.stringify({
          text: trimmedText,
          session_id: safeSessionId,
          history: safeHistory,
          cartItems: data.cartItems || [],
          flowContext: data.flowContext || undefined,
          liveMenu: cachedMenu.map(m => ({
            id: m.id,
            name: m.name,
            price: m.price,
            is_available: m.is_available,
            category_id: m.category_id,
            description: m.description || '',
            variants: Array.isArray(m.variants) ? m.variants : [],
            image_url: m.image_url || '/placeholder.webp',
          })),
          categories: cachedCategories,
          authorizedOrder,
        }),
      });
      clearTimeout(timeoutId);

      if (!pyRes.ok) {
        console.error(`[AmirBot] Python API returned HTTP ${pyRes.status}`);
        return {
          reply: `AmirBot is temporarily unable to process that request right now. Please browse /menu or call us at ${SHOP_PHONE_LOCAL}.`,
          actions: [],
        };
      }

      const pyJson = await pyRes.json() as { reply?: string; actions?: any[] };
      const rawReply = String(pyJson?.reply || '').trim();
      const validatedActions = validatePythonActions(pyJson?.actions || [], data.cartItems);

      // If tracking was authorized in Node without AMIRBOT_INTERNAL_SECRET configured on Vercel preview, surface verified status safely in Node
      let finalReply = rawReply;
      if (
        authorizedOrder &&
        !process.env.AMIRBOT_INTERNAL_SECRET &&
        validatedActions.some(a => a.type === 'TRACK_ORDER') &&
        !finalReply.includes(String(authorizedOrder.status || ''))
      ) {
        const riderNote = authorizedOrder.rider_name ? ` Rider: ${authorizedOrder.rider_name}.` : '';
        const cancelNote = authorizedOrder.cancel_reason ? ` Reason: ${authorizedOrder.cancel_reason}.` : '';
        finalReply = `Active Order Status: '${authorizedOrder.status}'.${riderNote}${cancelNote} ${finalReply}`;
      }

      return {
        reply: finalReply || 'Sorry, I could not understand that. Could you please rephrase?',
        actions: validatedActions,
      };
    } catch (err: any) {
      clearTimeout(timeoutId);
      console.error('[AmirBot] Self-hosted Python API unavailable:', err instanceof Error ? err.message : String(err));
      return {
        reply: `AmirBot is temporarily unavailable right now. Please browse the menu to order, or call us at ${SHOP_PHONE_LOCAL}.`,
        actions: [],
      };
    }
  });
