import { apiRequest, buildApiUrl, getApiBaseUrl, type SignedCloudinaryPayload } from './apiClient';
import type { Category, HighlightItem, ItemVariant, MenuItem } from '../types';
import type { LayoutPageKey, SiteLayoutConfig } from './layoutContent';
import type { ShopOperatingHours, ShopStatus } from './shop';

// --- Auth & Admin Session ---
export const loginAdminFn = ({ data }: { data: { pin: string; turnstileToken?: string } }) =>
  apiRequest<{ success: boolean; blocked?: boolean; expiresAt?: string; error?: string }>('/api/admin/auth/login', {
    method: 'POST',
    body: { pin: data.pin },
    turnstileToken: data.turnstileToken,
  });

export const validateAdminSessionFn = (opts?: { data?: { token?: string } }) =>
  apiRequest<{ valid: boolean }>('/api/admin/auth/validate', {
    method: 'POST',
    body: opts?.data || {},
  });

export const logoutAdminFn = (opts?: { data?: { token?: string } }) =>
  apiRequest<{ success: boolean }>('/api/admin/auth/logout', {
    method: 'POST',
    body: opts?.data || {},
  });

// --- Shop Settings & Status ---
export interface ShopStatusResponse extends ShopStatus {
  serverNow: string;
  deviceDailyLimit?: number;
  deviceDailyUsed?: number;
  deviceDailyRemaining?: number;
  deviceResetLabel?: string;
}

export const getShopStatusFn = () => apiRequest<ShopStatusResponse>('/api/shop/status');
export const getPublicShopHoursFn = () => apiRequest<ShopOperatingHours>('/api/shop/hours');

export const getAdminShopHoursFn = (_opts?: { data?: { pin?: string; token?: string } }) =>
  apiRequest<ShopOperatingHours>('/api/admin/shop/hours', { method: 'POST', body: {} });

export const saveShopHoursFn = ({ data }: { data: { openTime: string; closeTime: string; pin?: string; token?: string } }) =>
  apiRequest<{ success: boolean; hours: ShopOperatingHours }>('/api/admin/shop/hours', {
    method: 'PUT',
    body: { openTime: data.openTime, closeTime: data.closeTime },
  });

export const resetShopHoursFn = (_opts?: { data?: { pin?: string; token?: string } }) =>
  apiRequest<{ success: boolean; hours: ShopOperatingHours }>('/api/admin/shop/hours/reset', {
    method: 'POST',
    body: {},
  });

// --- Layout CMS ---
export const getPublishedLayoutFn = () => apiRequest<SiteLayoutConfig>('/api/layout/published');

export const getAdminLayoutFn = ({ data }: { data: { pin?: string } }) =>
  apiRequest('/api/admin/layout', { method: 'POST', body: data });

export const saveLayoutDraftFn = ({ data }: { data: { pin?: string; draft: SiteLayoutConfig } }) =>
  apiRequest('/api/admin/layout/draft', { method: 'PUT', body: data });

export const publishLayoutFn = ({ data }: { data: { pin?: string; draft?: SiteLayoutConfig } }) =>
  apiRequest('/api/admin/layout/publish', { method: 'POST', body: data });

export const resetLayoutPageDefaultFn = ({ data }: { data: { pin?: string; pageKey: LayoutPageKey | 'all'; publishImmediately?: boolean } }) =>
  apiRequest('/api/admin/layout/reset-page', { method: 'POST', body: data });

// --- Menu & Media ---
export const getCategories = () => apiRequest<Category[]>('/api/menu/categories');

export const getMenuItems = (opts?: { data?: string }) => {
  const cat = opts?.data ? `?category=${encodeURIComponent(opts.data)}` : '';
  return apiRequest<MenuItem[]>(`/api/menu/items${cat}`);
};

export const searchMenuItems = ({ data }: { data: string }) =>
  apiRequest<MenuItem[]>(`/api/menu/search?q=${encodeURIComponent(data || '')}`);

export const refreshCartPricesFn = ({ data }: { data: { itemIds: string[] } }) =>
  apiRequest<{ items: Array<{ id: string; name: string; price: number; original_price: number | null; is_available: boolean; variants: ItemVariant[] }>; error?: string }>(
    '/api/menu/refresh-cart',
    { method: 'POST', body: data }
  );

export const getCategoryImagesFn = () => apiRequest<Record<string, string>>('/api/menu/category-images');
export const getHighlightImagesFn = () => apiRequest<Record<string, string>>('/api/menu/highlight-images');
export const getHighlightsFn = () => apiRequest<HighlightItem[]>('/api/menu/highlights');

export const signAdminMediaUploadFn = (data: {
  folder: 'items' | 'categories' | 'highlights' | 'layout';
  resourceType?: 'image' | 'video' | 'raw';
  mimeType: string;
  fileSizeBytes: number;
  fileName?: string;
}) =>
  apiRequest<{ success: boolean } & SignedCloudinaryPayload>('/api/admin/media/sign-upload', {
    method: 'POST',
    body: data,
  });

export const uploadAdminImageFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/menu/upload-image', { method: 'POST', body: data });

export const validateExternalImageUrlFn = ({ data }: { data: { url: string } }) =>
  apiRequest('/api/admin/menu/validate-image-url', { method: 'POST', body: data });

export const getAdminMenuDataFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/menu', { method: 'POST', body: data });

export const createMenuItemFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/menu/items', { method: 'POST', body: data });

export const updateMenuItemFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/menu/items', { method: 'PUT', body: data });

export const deleteMenuItemFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/menu/items', { method: 'DELETE', body: data });

export const reorderMenuItemsFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/menu/items/reorder', { method: 'POST', body: data });

export const createCategoryFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/menu/categories', { method: 'POST', body: data });

export const updateCategoryFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/menu/categories', { method: 'PUT', body: data });

export const reassignCategoryItemsFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/menu/categories/reassign', { method: 'POST', body: data });

export const deleteCategoryFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/menu/categories', { method: 'DELETE', body: data });

export const reorderCategoriesFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/menu/categories/reorder', { method: 'POST', body: data });

export const createHighlightFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/menu/highlights', { method: 'POST', body: data });

export const updateHighlightFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/menu/highlights', { method: 'PUT', body: data });

export const deleteHighlightFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/menu/highlights', { method: 'DELETE', body: data });

export const reorderHighlightsFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/menu/highlights/reorder', { method: 'POST', body: data });

// --- Location & Pricing ---
export const reverseGeocodeFn = ({ data }: { data: { lat: number; lng: number } }) =>
  apiRequest<string | null>('/api/location/reverse-geocode', { method: 'POST', body: data });

export const quoteDeliveryFn = ({ data }: { data: { lat?: number | null; lng?: number | null; address?: string; subtotal: number; paymentMethod?: 'cod' | 'online_transfer' } }) =>
  apiRequest<{
    ok: boolean;
    addressLocated?: boolean;
    distanceKm?: number;
    distanceFee?: number;
    codFee?: number;
    totalDeliveryFee?: number;
    total?: number;
    error?: string;
  }>('/api/pricing/quote-delivery', { method: 'POST', body: data });

// --- AmirBot Chat ---
export const chatWithAmirBot = ({ data, turnstileToken }: { data: any; turnstileToken?: string }) =>
  apiRequest<{ reply: string; actions: any[]; escalated?: boolean }>('/api/chat', {
    method: 'POST',
    body: data,
    turnstileToken,
  });

// --- Orders & Kitchen ---
export const createOrder = ({ data, turnstileToken }: { data: any; turnstileToken?: string }) =>
  apiRequest<{
    success: boolean;
    orderId?: string;
    cancellationToken?: string;
    trackingToken?: string;
    code?: string;
    currentSubtotal?: number;
    error?: string;
  }>('/api/orders', { method: 'POST', body: data, turnstileToken });

export const getPublicOrders = ({ data }: { data: { orderIds: string[]; tokens?: Record<string, string>; trackingToken?: string } }) =>
  apiRequest<any[]>('/api/orders/public', { method: 'POST', body: data });

export const getKitchenOrders = ({ data }: { data: any }) =>
  apiRequest('/api/admin/orders/kitchen', { method: 'POST', body: data });

export const getCompletedOrdersFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/orders/history', { method: 'POST', body: data });

export const approvePaymentFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/orders/approve-payment', { method: 'POST', body: data });

export const rejectPaymentFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/orders/reject-payment', { method: 'POST', body: data });

export const updateOrderStatus = ({ data }: { data: any }) =>
  apiRequest('/api/admin/orders/status', { method: 'POST', body: data });

// --- Cancellations & Refunds ---
export const signCancellationProofUploadFn = (
  data: { orderId: string; cancellationToken: string; mimeType: string; fileSizeBytes: number; fileName?: string },
  turnstileToken?: string
) =>
  apiRequest<{ success: boolean } & SignedCloudinaryPayload>('/api/cancellation/sign-upload', {
    method: 'POST',
    body: data,
    turnstileToken,
  });

export const uploadCancellationProofFn = ({ data, turnstileToken }: { data: any; turnstileToken?: string }) =>
  apiRequest<{ success: boolean; proofPath?: string; error?: string }>('/api/cancellation/upload-proof', {
    method: 'POST',
    body: data,
    turnstileToken,
  });

export const cancelOrderCustomerFn = ({ data, turnstileToken }: { data: any; turnstileToken?: string }) =>
  apiRequest<{ success: boolean; alreadyCanceled?: boolean; refundStatus?: string; message?: string; error?: string }>(
    '/api/cancellation/cancel',
    { method: 'POST', body: data, turnstileToken }
  );

export const listCancellationsAdminFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/cancellations/list', { method: 'POST', body: data });

export const getProofSignedUrlFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/cancellations/proof-url', { method: 'POST', body: data });

export const reviewRefundFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/cancellations/review-refund', { method: 'POST', body: data });

export const markRefundPaidFn = ({ data }: { data: any }) =>
  apiRequest('/api/admin/cancellations/mark-paid', { method: 'POST', body: data });

// --- Customer Feedback ---
export const PREDEFINED_FEEDBACK_CHIPS = [
  'The food was fresh and delicious.',
  'The order arrived on time.',
  'The food was tasty and well-packed.',
  'The portion size was good.',
  'The ordering process was easy.',
  'The delivery service was good.',
  'Everything was great. I enjoyed my meal.',
] as const;

export interface FeedbackData {
  id?: string;
  order_id: string;
  rating: number;
  chips: string[];
  comment: string | null;
  created_at?: string;
}

export interface AdminFeedbackItem {
  id: string;
  orderId: string;
  rating: number;
  chips: string[];
  comment: string | null;
  createdAt: string;
  customerName: string;
  customerPhoneMasked: string;
  orderTotal: number;
  orderShortCode: string;
  orderCreatedAt: string;
  orderStatus: string | null;
  paymentMethod: string | null;
  orderMissing: boolean;
}

export interface AdminFeedbackStats {
  totalCount: number;
  averageRating: number;
  fiveStarCount: number;
  lowRatingCount: number;
}

export interface AdminFeedbackResponse {
  success: boolean;
  items: AdminFeedbackItem[];
  totalFiltered: number;
  stats: AdminFeedbackStats;
  page: number;
  pageSize: number;
  totalPages: number;
  pendingMigration: boolean;
  error?: string;
}

export interface AdminFeedbackOrderItemDetail {
  id: string;
  name: string;
  quantity: number;
  unitPrice: number;
  variants: { name: string; price: number }[];
}

export interface AdminFeedbackOrderDetails {
  orderMissing: boolean;
  feedback: AdminFeedbackItem;
  order: {
    id: string;
    shortCode: string;
    status: string;
    createdAt: string;
    canceledAt: string | null;
    cancelReason: string | null;
    customerName: string;
    customerPhone: string;
    customerEmail: string;
    deliveryAddress: string;
    paymentMethod: string;
    paymentReviewStatus: string | null;
    paymentTrxIdMasked: string | null;
    subtotal: number;
    deliveryFee: number;
    distanceFee: number;
    codFee: number;
    total: number;
    riderName: string | null;
    riderPhone: string | null;
    items: AdminFeedbackOrderItemDetail[];
  } | null;
}

export const submitFeedbackFn = ({ data, turnstileToken }: { data: { orderId: string; rating: number; chips: string[]; comment?: string }; turnstileToken?: string }) =>
  apiRequest<{ success: boolean; error?: string; feedback?: FeedbackData; pendingMigration?: boolean }>('/api/feedback', {
    method: 'POST',
    body: data,
    turnstileToken,
  });

export const getFeedbackForOrderFn = ({ data }: { data: { orderId: string } }) =>
  apiRequest<{ success: boolean; feedback: FeedbackData | null; error?: string }>(`/api/feedback/${encodeURIComponent(data.orderId)}`);

export const getAdminFeedbackListFn = ({ data }: { data: any }) =>
  apiRequest<AdminFeedbackResponse>('/api/admin/feedback/list', { method: 'POST', body: data });

export const getAdminFeedbackDetailsFn = ({ data }: { data: { feedbackId: string } }) =>
  apiRequest<{ success: boolean; details?: AdminFeedbackOrderDetails; error?: string }>('/api/admin/feedback/details', {
    method: 'POST',
    body: data,
  });

// --- Web Push ---
export const getVapidPublicKeyFn = () => apiRequest<{ publicKey: string }>('/api/push/vapid-key', { method: 'POST', body: {} });
export const subscribeToPushFn = ({ data }: { data: { subscription: any; orderId: string } }) =>
  apiRequest<{ success: boolean; error?: string }>('/api/push/subscribe', { method: 'POST', body: data });
export const subscribeAdminPushFn = ({ data }: { data: any }) =>
  apiRequest<{ success: boolean; error?: string }>('/api/admin/push/subscribe', { method: 'POST', body: data });
export const sendTestAdminPushFn = ({ data }: { data?: any }) =>
  apiRequest('/api/admin/push/test', { method: 'POST', body: data || {} });

// --- Customer Support (Chatwoot -> n8n Workflow 2 -> Gemini) ---
export interface SupportChatMessage {
  id: string;
  role: 'customer' | 'support';
  content: string;
  createdAt: string;
}

export interface SupportMessageResponse {
  success: boolean;
  serviceAvailable: boolean;
  conversationId?: number;
  userMessageId?: number;
  reply?: string | null;
  replyMessageId?: number | null;
  pendingReply?: boolean;
  notice?: string;
  messages?: SupportChatMessage[];
  error?: string;
}

export const getSupportStatusFn = () =>
  apiRequest<{ available: boolean; phone: string }>('/api/support/status');

export const getSupportMessagesFn = (sessionId: string) =>
  apiRequest<{ success: boolean; serviceAvailable: boolean; messages: SupportChatMessage[] }>(
    `/api/support/messages?sessionId=${encodeURIComponent(sessionId)}`
  );

export const sendSupportMessageFn = (data: {
  sessionId: string;
  message: string;
  customerName?: string;
}) =>
  apiRequest<SupportMessageResponse>('/api/support/message', {
    method: 'POST',
    body: data,
  });

export { buildApiUrl, getApiBaseUrl };
