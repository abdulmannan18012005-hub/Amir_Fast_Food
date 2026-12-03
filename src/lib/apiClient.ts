import { UserFacingError, type ErrorCode } from './errors';

export function getApiBaseUrl(): string {
  const configured =
    (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_BASE_URL
      ? String((import.meta as any).env.VITE_API_BASE_URL)
      : ''
    ).trim();

  if (configured) {
    return configured.replace(/\/+$/, '');
  }

  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      return 'http://localhost:4000';
    }
  }

  return '';
}

export function buildApiUrl(path: string): string {
  const base = getApiBaseUrl();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalizedPath}`;
}

export interface ApiFetchOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  turnstileToken?: string;
}

export async function apiRequest<T = any>(path: string, options: ApiFetchOptions = {}): Promise<T> {
  const { body, headers, turnstileToken, ...rest } = options;
  const finalHeaders: Record<string, string> = {
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(turnstileToken ? { 'X-Turnstile-Token': turnstileToken } : {}),
    ...(headers as Record<string, string> | undefined),
  };

  let res: Response;
  try {
    res = await fetch(buildApiUrl(path), {
      ...rest,
      credentials: 'include',
      headers: finalHeaders,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new Error('Failed to fetch from backend API. Please check your internet connection.');
  }

  const text = await res.text();
  let parsed: any = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  if (!res.ok) {
    const msg =
      (parsed && typeof parsed === 'object' && (parsed.error || parsed.message)) ||
      `Request failed with status ${res.status}`;
    const code = (parsed && typeof parsed === 'object' && parsed.code ? parsed.code : 'validation') as ErrorCode;
    throw new UserFacingError(String(msg), code);
  }

  return parsed as T;
}

export interface SignedCloudinaryPayload {
  uploadUrl: string;
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  publicId: string;
  resourceType: 'image' | 'video' | 'raw';
  type: 'upload' | 'authenticated';
}

export async function uploadFileDirectToCloudinary(
  file: File,
  signed: SignedCloudinaryPayload
): Promise<{ secureUrl: string; publicId: string; format: string }> {
  const form = new FormData();
  form.append('file', file);
  form.append('api_key', signed.apiKey);
  form.append('timestamp', String(signed.timestamp));
  form.append('signature', signed.signature);
  form.append('folder', signed.folder);
  form.append('public_id', signed.publicId);
  form.append('type', signed.type);

  const res = await fetch(signed.uploadUrl, {
    method: 'POST',
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.public_id) {
    throw new Error(data?.error?.message || 'Direct media upload to Cloudinary failed.');
  }
  return {
    secureUrl: String(data.secure_url || ''),
    publicId: String(data.public_id),
    format: String(data.format || 'png'),
  };
}
