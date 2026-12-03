import crypto from 'node:crypto';
import type { Request } from 'express';
import { isCloudinaryConfigured } from '../config/env.js';
import { sanitizeAdminSearchTerm, findOrderIdsByHexFragment, buildSafeOrderOrClause } from '../lib/adminSearch.js';
import { UserFacingError } from '../lib/errors.js';
import { detectImageExtension, MAX_IMAGE_BYTES } from '../lib/imageValidation.js';
import { SHOP_PHONE_LOCAL } from '../lib/shop.js';
import { getSupabaseServer } from '../lib/supabase.js';
import { timingSafeCompare } from '../middleware/auth.js';
import { checkRateLimit } from './rateLimit.js';
import { sendOrderPush } from './push.js';
import { recordOutboxEvent } from './outbox.js';
import {
  createCloudinarySignedProofUrl,
  isCloudinaryProofRef,
  uploadRefundProofBufferToCloudinary,
  verifyCloudinaryRefundProofExists,
} from './cloudinary.js';

const BUCKET_NAME = 'payment-proofs';

function verifyTokenHash(rawToken: string | undefined, storedHash: string | null | undefined): boolean {
  if (!rawToken || !storedHash || typeof rawToken !== 'string' || typeof storedHash !== 'string') {
    return false;
  }
  try {
    const computed = crypto.createHash('sha256').update(rawToken.trim()).digest('hex');
    return timingSafeCompare(computed, storedHash.trim());
  } catch {
    return false;
  }
}

export async function authorizeCustomerCancellationProof(params: {
  orderId: string;
  cancellationToken: string;
  clientIp?: string;
}): Promise<void> {
  const { orderId, cancellationToken, clientIp } = params;
  if (!orderId || !cancellationToken) {
    throw new UserFacingError('Missing order authorization token.', 'unauthorized');
  }

  const allowed = await checkRateLimit(clientIp || 'unknown', 'upload_proof', 10, 60000);
  if (!allowed) {
    throw new UserFacingError('Too many upload attempts. Please wait a minute and try again.', 'rate_limited');
  }

  const supabase = getSupabaseServer();
  const { data: order, error } = await supabase
    .from('orders')
    .select('id, status, payment_method, cancellation_token_hash')
    .eq('id', orderId)
    .maybeSingle();

  if (error || !order) throw new UserFacingError('Order not found.', 'validation');
  if (order.status !== 'received') {
    throw new UserFacingError('This order can no longer be canceled online.', 'cancellation_ineligible');
  }
  if (order.payment_method !== 'online_transfer') {
    throw new UserFacingError('Payment proof is only required for online transfer orders.', 'validation');
  }
  if (!order.cancellation_token_hash || !verifyTokenHash(cancellationToken, order.cancellation_token_hash)) {
    throw new UserFacingError('Unauthorized cancellation request.', 'unauthorized');
  }
}

export async function uploadCancellationProof(params: {
  orderId: string;
  cancellationToken: string;
  fileName: string;
  mimeType: string;
  base64Data: string;
  req?: Request;
  clientIp?: string;
}): Promise<{ success: true; proofPath: string }> {
  const { orderId, cancellationToken, mimeType, base64Data, clientIp } = params;
  await authorizeCustomerCancellationProof({ orderId, cancellationToken, clientIp });

  if (!base64Data || !mimeType) {
    throw new UserFacingError('No proof file data received.', 'validation');
  }
  const cleanBase64 = base64Data.replace(/^data:image\/[a-zA-Z0-9.+_-]+;base64,/, '');
  const buffer = Buffer.from(cleanBase64, 'base64');
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new UserFacingError('File size exceeds the 5 MB limit.', 'validation');
  }
  if (buffer.length < 32) {
    throw new UserFacingError('Invalid or empty image file.', 'validation');
  }
  const ext = detectImageExtension(buffer, mimeType);
  const contentType = ext === 'jpg' ? 'image/jpeg' : ext === 'png' ? 'image/png' : 'image/webp';

  // Prefer Cloudinary private authenticated asset when configured (does not store user proofs publicly or on Railway disk)
  if (isCloudinaryConfigured()) {
    const uploaded = await uploadRefundProofBufferToCloudinary({ buffer, orderId, ext });
    return { success: true, proofPath: uploaded.storedProofRef };
  }

  // Fallback to existing Supabase private payment-proofs bucket
  const sanitizedOrderPrefix = orderId.replace(/[^a-zA-Z0-9-]/g, '');
  const filePath = `${sanitizedOrderPrefix}/${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${ext}`;
  const supabase = getSupabaseServer();
  const { error: uploadErr } = await supabase.storage.from(BUCKET_NAME).upload(filePath, buffer, {
    contentType,
    cacheControl: '3600',
    upsert: false,
  });

  if (uploadErr) {
    console.error('[uploadCancellationProof] Storage error:', uploadErr);
    throw new UserFacingError('Failed to save payment proof. Ensure private storage bucket is configured.', 'validation');
  }

  return { success: true, proofPath: filePath };
}

export async function cancelOrderCustomer(params: {
  orderId: string;
  cancellationToken: string;
  reason: string;
  proofPath?: string;
  clientIp?: string;
}) {
  const { orderId, cancellationToken, reason, proofPath, clientIp } = params;
  const allowed = await checkRateLimit(clientIp || 'unknown', 'cancel_order', 10, 60000);
  if (!allowed) {
    throw new UserFacingError('Too many cancellation requests. Please try again shortly.', 'rate_limited');
  }

  const cleanReason = String(reason || '').trim().replace(/<[^>]*>/g, '');
  if (cleanReason.length < 5 || cleanReason.length > 250) {
    throw new UserFacingError('Please provide a valid reason (5 to 250 characters).', 'validation');
  }

  const supabase = getSupabaseServer();
  const { data: order, error: fetchErr } = await supabase
    .from('orders')
    .select('id, status, payment_method, total_amount, delivery_fee, customer_name, customer_phone, cancellation_token_hash')
    .eq('id', orderId)
    .maybeSingle();

  if (fetchErr || !order) {
    throw new UserFacingError('Order not found.', 'validation');
  }

  if (order.status !== 'received') {
    if (order.status === 'canceled') {
      return { success: true, alreadyCanceled: true, message: 'Order is already canceled.' };
    }
    throw new UserFacingError(
      'Your order is already being prepared in our kitchen and cannot be canceled. Please call 0301-4265785.',
      'cancellation_ineligible'
    );
  }

  if (!order.cancellation_token_hash) {
    throw new UserFacingError(
      `This order was placed before cancellation tokens were enabled. Please call us directly on ${SHOP_PHONE_LOCAL} to cancel.`,
      'unauthorized'
    );
  }
  if (!verifyTokenHash(cancellationToken, order.cancellation_token_hash)) {
    throw new UserFacingError(
      `Cancellation authorization failed. Please call us directly on ${SHOP_PHONE_LOCAL} for assistance.`,
      'unauthorized'
    );
  }

  const isOnline = order.payment_method === 'online_transfer';
  const sanitizedOrderPrefix = orderId.replace(/[^a-zA-Z0-9-]/g, '');
  const normalizedProofPath = proofPath ? String(proofPath).trim() : '';

  if (isOnline && !normalizedProofPath) {
    throw new UserFacingError('Please upload a payment proof screenshot to request a refund.', 'validation');
  }

  if (normalizedProofPath) {
    if (isCloudinaryProofRef(normalizedProofPath)) {
      const exists = await verifyCloudinaryRefundProofExists(normalizedProofPath, orderId);
      if (!exists) {
        throw new UserFacingError('Uploaded Cloudinary payment proof could not be verified for this order. Please upload again.', 'validation');
      }
    } else {
      if (
        normalizedProofPath.includes('..') ||
        !normalizedProofPath.startsWith(`${sanitizedOrderPrefix}/`) ||
        normalizedProofPath.split('/').length !== 2
      ) {
        throw new UserFacingError('Invalid payment proof path for this order.', 'validation');
      }
      const fileName = normalizedProofPath.split('/')[1];
      const { data: listedFiles, error: listErr } = await supabase.storage
        .from(BUCKET_NAME)
        .list(sanitizedOrderPrefix, { search: fileName });
      const existsInBucket = !listErr && Array.isArray(listedFiles) && listedFiles.some((f: any) => f.name === fileName);
      if (!existsInBucket) {
        throw new UserFacingError('Uploaded payment proof could not be verified in storage. Please upload again.', 'validation');
      }
    }
  }

  const nowIso = new Date().toISOString();
  const refundStatus = isOnline ? 'pending_review' : 'not_required';
  const updates: any = {
    status: 'canceled',
    cancel_reason: cleanReason,
    canceled_at: nowIso,
    status_changed_at: nowIso,
    cancellation_source: 'customer',
    refund_status: refundStatus,
    ...(normalizedProofPath ? { refund_proof_path: normalizedProofPath } : {}),
  };

  let { data: updatedRow, error: updateErr } = await supabase
    .from('orders')
    .update(updates)
    .eq('id', orderId)
    .eq('status', 'received')
    .select('id')
    .maybeSingle();

  if (updateErr && (updateErr.code === '42703' || updateErr.message?.includes('refund_status') || updateErr.message?.includes('cancellation_source'))) {
    const res = await supabase
      .from('orders')
      .update({
        status: 'canceled',
        cancel_reason: cleanReason,
        canceled_at: nowIso,
        status_changed_at: nowIso,
      })
      .eq('id', orderId)
      .eq('status', 'received')
      .select('id')
      .maybeSingle();
    updatedRow = res.data;
    updateErr = res.error;
  }

  if (updateErr) {
    console.error('[cancelOrderCustomer] Update error:', updateErr);
    throw new UserFacingError('Failed to cancel order due to a database error.', 'validation');
  }

  if (!updatedRow) {
    const { data: latest } = await supabase.from('orders').select('status').eq('id', orderId).maybeSingle();
    if (latest?.status === 'canceled') {
      return { success: true, alreadyCanceled: true };
    }
    throw new UserFacingError(
      'Your order just started preparation in the kitchen and cannot be canceled online now. Please call 0301-4265785.',
      'cancellation_ineligible'
    );
  }

  const code = orderId.slice(0, 8).toUpperCase();
  const pushMsg = isOnline
    ? `Order #${code} canceled. Your refund request is under review (3-4 hours).`
    : `Order #${code} has been canceled per your request.`;

  await Promise.race([
    sendOrderPush(orderId, 'canceled', 'Amir Fast Food', pushMsg),
    new Promise(r => setTimeout(r, 4000)),
  ]).catch(() => {});

  void recordOutboxEvent({
    eventType: isOnline ? 'refund.requested' : 'order.canceled',
    aggregateId: orderId,
    payload: {
      orderId,
      shortCode: code,
      customerName: order.customer_name,
      customerPhone: order.customer_phone,
      paymentMethod: order.payment_method,
      refundStatus,
      reason: cleanReason,
      totalPayable: Number(order.total_amount || 0) + Number(order.delivery_fee || 0),
    },
  });

  return {
    success: true,
    refundStatus,
    message: isOnline
      ? 'Order canceled! Your payment proof was received and refund review is pending.'
      : 'Order canceled successfully.',
  };
}

export async function listCancellationsAdmin(params: {
  tab?: 'pending_review' | 'approved' | 'paid' | 'rejected' | 'history' | 'all';
  search?: string;
  page?: number;
  pageSize?: number;
}) {
  const supabase = getSupabaseServer();
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = Math.min(50, Math.max(5, Number(params.pageSize) || 20));
  const offset = (page - 1) * pageSize;
  const tab = params.tab || 'all';

  let query = supabase
    .from('orders')
    .select(
      'id, status, payment_method, total_amount, delivery_fee, customer_name, customer_phone, delivery_address, payment_trx_id, payment_review_status, payment_verified_at, cancel_reason, canceled_at, cancellation_source, refund_status, refund_proof_path, refund_reviewed_at, refund_paid_at, refund_trx_ref, refund_admin_note, created_at, order_items(*, menu_items(name))',
      { count: 'exact' }
    )
    .eq('status', 'canceled')
    .order('canceled_at', { ascending: false });

  if (tab === 'pending_review') query = query.eq('refund_status', 'pending_review');
  else if (tab === 'approved') query = query.eq('refund_status', 'approved');
  else if (tab === 'paid') query = query.eq('refund_status', 'paid');
  else if (tab === 'rejected') query = query.eq('refund_status', 'rejected');

  const q = sanitizeAdminSearchTerm(params.search, 60);
  if (q) {
    const matchedIds = await findOrderIdsByHexFragment(supabase, q);
    const orClause = buildSafeOrderOrClause(['customer_name', 'customer_phone', 'payment_trx_id'], q, matchedIds);
    query = query.or(orClause);
  }

  query = query.range(offset, offset + pageSize - 1);
  const { data: rows, count: totalFiltered, error } = await query;

  if (error && (error.code === '42703' || error.message?.includes('refund_status'))) {
    const fallbackQuery = supabase
      .from('orders')
      .select('id, status, payment_method, total_amount, delivery_fee, customer_name, customer_phone, delivery_address, payment_trx_id, cancel_reason, canceled_at, created_at, order_items(*, menu_items(name))', { count: 'exact' })
      .eq('status', 'canceled')
      .order('canceled_at', { ascending: false })
      .range(offset, offset + pageSize - 1);
    const res = await fallbackQuery;
    return {
      orders: res.data || [],
      totalCount: res.count || 0,
      counts: { pending_review: 0, approved: 0, paid: 0, rejected: 0, history: res.count || 0 },
    };
  }

  if (error) {
    console.error('[listCancellationsAdmin] Error:', error);
    throw new UserFacingError('Failed to fetch cancellations.');
  }

  const [{ count: pendingCount }, { count: approvedCount }, { count: paidCount }, { count: rejectedCount }, { count: historyCount }] =
    await Promise.all([
      supabase.from('orders').select('*', { count: 'exact', head: true }).eq('status', 'canceled').eq('refund_status', 'pending_review'),
      supabase.from('orders').select('*', { count: 'exact', head: true }).eq('status', 'canceled').eq('refund_status', 'approved'),
      supabase.from('orders').select('*', { count: 'exact', head: true }).eq('status', 'canceled').eq('refund_status', 'paid'),
      supabase.from('orders').select('*', { count: 'exact', head: true }).eq('status', 'canceled').eq('refund_status', 'rejected'),
      supabase.from('orders').select('*', { count: 'exact', head: true }).eq('status', 'canceled'),
    ]);

  return {
    orders: rows || [],
    totalCount: totalFiltered || 0,
    counts: {
      pending_review: pendingCount || 0,
      approved: approvedCount || 0,
      paid: paidCount || 0,
      rejected: rejectedCount || 0,
      history: historyCount || 0,
    },
  };
}

export async function getProofSignedUrl(proofPath: string): Promise<{ success: true; signedUrl: string }> {
  if (!proofPath || typeof proofPath !== 'string') {
    throw new UserFacingError('Invalid proof image path.', 'validation');
  }
  const clean = proofPath.trim();
  if (isCloudinaryProofRef(clean)) {
    const signedUrl = createCloudinarySignedProofUrl(clean, 900);
    return { success: true, signedUrl };
  }

  const supabase = getSupabaseServer();
  const { data: signedRes, error } = await supabase.storage.from(BUCKET_NAME).createSignedUrl(clean, 900);
  if (error || !signedRes?.signedUrl) {
    console.error('[getProofSignedUrl] Error:', error);
    throw new UserFacingError('Could not retrieve payment proof image. Please check storage bucket configuration.', 'validation');
  }
  return { success: true, signedUrl: signedRes.signedUrl };
}

export async function reviewRefund(params: {
  orderId: string;
  action: 'approve' | 'reject';
  adminNote?: string;
}) {
  const { orderId, action, adminNote } = params;
  const cleanNote = String(adminNote || '').trim().replace(/<[^>]*>/g, '');
  if (action === 'reject' && cleanNote.length < 5) {
    throw new UserFacingError('Please provide a rejection note explaining the reason (min 5 characters).', 'validation');
  }

  const supabase = getSupabaseServer();
  const { data: current, error: fetchErr } = await supabase
    .from('orders')
    .select('id, status, payment_method, refund_status, total_amount, delivery_fee, customer_phone')
    .eq('id', orderId)
    .maybeSingle();

  if (fetchErr || !current) throw new UserFacingError('Order not found.', 'validation');
  if (current.status !== 'canceled' || current.payment_method !== 'online_transfer') {
    throw new UserFacingError('Order is not an online transfer cancellation eligible for refund.', 'validation');
  }
  if (current.refund_status !== 'pending_review') {
    throw new UserFacingError('This refund request has already been processed.', 'validation');
  }

  const nowIso = new Date().toISOString();
  const nextStatus = action === 'approve' ? 'approved' : 'rejected';
  const updates: any = {
    refund_status: nextStatus,
    refund_reviewed_at: nowIso,
    refund_admin_note: cleanNote || null,
  };

  const { error: updateErr } = await supabase.from('orders').update(updates).eq('id', orderId);
  if (updateErr) {
    console.error('[reviewRefund] Error:', updateErr);
    throw new UserFacingError('Failed to save refund review decision.', 'validation');
  }

  const code = orderId.slice(0, 8).toUpperCase();
  const pushMsg =
    action === 'approve'
      ? `Refund Approved! Your refund for Order #${code} has been verified and is being transferred.`
      : `Refund Request Update for Order #${code}: ${cleanNote || 'Payment proof could not be verified.'}`;

  await Promise.race([
    sendOrderPush(orderId, 'canceled', 'Amir Fast Food - Refund Update', pushMsg),
    new Promise(r => setTimeout(r, 4000)),
  ]).catch(() => {});

  void recordOutboxEvent({
    eventType: 'refund.reviewed',
    aggregateId: orderId,
    payload: { orderId, shortCode: code, decision: nextStatus, adminNote: cleanNote || null, customerPhone: current.customer_phone },
  });

  return { success: true, refundStatus: nextStatus };
}

export async function markRefundPaid(params: {
  orderId: string;
  refundTrxRef?: string;
  adminNote?: string;
}) {
  const { orderId, refundTrxRef, adminNote } = params;
  const cleanRef = String(refundTrxRef || '').trim().replace(/<[^>]*>/g, '');
  const cleanNote = String(adminNote || '').trim().replace(/<[^>]*>/g, '');

  const supabase = getSupabaseServer();
  const { data: current, error: fetchErr } = await supabase
    .from('orders')
    .select('id, status, payment_method, refund_status, total_amount, delivery_fee, customer_phone')
    .eq('id', orderId)
    .maybeSingle();

  if (fetchErr || !current) throw new UserFacingError('Order not found.', 'validation');
  if (current.refund_status !== 'approved') {
    throw new UserFacingError('Only approved refunds can be marked as paid. Please approve the refund review first.', 'validation');
  }

  const nowIso = new Date().toISOString();
  const { error: updateErr } = await supabase
    .from('orders')
    .update({
      refund_status: 'paid',
      refund_paid_at: nowIso,
      refund_trx_ref: cleanRef || null,
      refund_admin_note: cleanNote || null,
    })
    .eq('id', orderId);

  if (updateErr) {
    console.error('[markRefundPaid] Error:', updateErr);
    throw new UserFacingError('Failed to record refund payment.', 'validation');
  }

  const code = orderId.slice(0, 8).toUpperCase();
  const refText = cleanRef ? ` (Ref: ${cleanRef})` : '';
  const refundTotal = Number(current.total_amount || 0) + Number(current.delivery_fee || 0);
  const pushMsg = `Refund Completed! We have sent your refund of PKR ${refundTotal} to your account${refText}. Thank you!`;

  await Promise.race([
    sendOrderPush(orderId, 'canceled', 'Amir Fast Food - Refund Paid', pushMsg),
    new Promise(r => setTimeout(r, 4000)),
  ]).catch(() => {});

  void recordOutboxEvent({
    eventType: 'refund.paid',
    aggregateId: orderId,
    payload: { orderId, shortCode: code, refundTrxRef: cleanRef || null, refundTotal, customerPhone: current.customer_phone },
  });

  return { success: true };
}
