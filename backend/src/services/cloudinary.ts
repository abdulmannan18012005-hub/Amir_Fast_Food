import crypto from 'node:crypto';
import { v2 as cloudinary } from 'cloudinary';
import { env, isCloudinaryConfigured } from '../config/env.js';
import { UserFacingError } from '../lib/errors.js';
import { validateSignedUploadPolicy } from '../lib/imageValidation.js';

export type PublicUploadFolder = 'items' | 'categories' | 'highlights' | 'layout';
export type CloudinaryResourceType = 'image' | 'video' | 'raw';

let _configuredSignature = '';

function ensureCloudinaryConfigured(): typeof cloudinary {
  if (!isCloudinaryConfigured()) {
    throw new UserFacingError(
      'Cloudinary credentials (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET) are not configured on the server.',
      'validation'
    );
  }
  const sig = `${env.cloudinaryCloudName}:${env.cloudinaryApiKey}`;
  if (_configuredSignature !== sig) {
    cloudinary.config({
      cloud_name: env.cloudinaryCloudName,
      api_key: env.cloudinaryApiKey,
      api_secret: env.cloudinaryApiSecret,
      secure: true,
    });
    _configuredSignature = sig;
  }
  return cloudinary;
}

export interface SignedCloudinaryUploadParams {
  uploadUrl: string;
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  publicId: string;
  resourceType: CloudinaryResourceType;
  type: 'upload' | 'authenticated';
}

export function createSignedAdminMediaUpload(params: {
  folder: PublicUploadFolder;
  resourceType?: CloudinaryResourceType;
  mimeType: string;
  fileSizeBytes: number;
  fileName?: string;
}): SignedCloudinaryUploadParams {
  const sdk = ensureCloudinaryConfigured();
  if (!['items', 'categories', 'highlights', 'layout'].includes(params.folder)) {
    throw new UserFacingError('Invalid upload folder.', 'validation');
  }
  const resourceType: CloudinaryResourceType = params.resourceType || 'image';
  validateSignedUploadPolicy({
    resourceType,
    mimeType: params.mimeType,
    fileSizeBytes: params.fileSizeBytes,
    fileName: params.fileName,
  });

  const timestamp = Math.floor(Date.now() / 1000);
  const folder = `amir-fast-food/${params.folder}`;
  const publicId = `${params.folder}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;

  const signPayload = {
    folder,
    public_id: publicId,
    timestamp,
    type: 'upload',
  };

  const signature = sdk.utils.api_sign_request(signPayload, env.cloudinaryApiSecret);

  return {
    uploadUrl: `https://api.cloudinary.com/v1_1/${env.cloudinaryCloudName}/${resourceType}/upload`,
    cloudName: env.cloudinaryCloudName,
    apiKey: env.cloudinaryApiKey,
    timestamp,
    signature,
    folder,
    publicId,
    resourceType,
    type: 'upload',
  };
}

/**
 * Generates signed direct upload credentials for private/authenticated refund proof screenshots.
 * Assets uploaded with type="authenticated" cannot be fetched anonymously via plain CDN URLs.
 */
export function createSignedRefundProofUpload(params: {
  orderId: string;
  mimeType: string;
  fileSizeBytes: number;
  fileName?: string;
}): SignedCloudinaryUploadParams {
  const sdk = ensureCloudinaryConfigured();
  const safeOrderPrefix = params.orderId.replace(/[^a-zA-Z0-9-]/g, '');
  if (!safeOrderPrefix) {
    throw new UserFacingError('Invalid order ID.', 'validation');
  }
  validateSignedUploadPolicy({
    resourceType: 'image',
    mimeType: params.mimeType,
    fileSizeBytes: params.fileSizeBytes,
    fileName: params.fileName,
  });

  const timestamp = Math.floor(Date.now() / 1000);
  const folder = `amir-fast-food/refund-proofs/${safeOrderPrefix}`;
  const publicId = `proof_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;

  const signPayload = {
    folder,
    public_id: publicId,
    timestamp,
    type: 'authenticated',
  };

  const signature = sdk.utils.api_sign_request(signPayload, env.cloudinaryApiSecret);

  return {
    uploadUrl: `https://api.cloudinary.com/v1_1/${env.cloudinaryCloudName}/image/upload`,
    cloudName: env.cloudinaryCloudName,
    apiKey: env.cloudinaryApiKey,
    timestamp,
    signature,
    folder,
    publicId,
    resourceType: 'image',
    type: 'authenticated',
  };
}

export async function uploadAdminBufferToCloudinary(params: {
  buffer: Buffer;
  folder: PublicUploadFolder;
  ext: 'jpg' | 'png' | 'webp';
}): Promise<{ publicUrl: string; publicId: string }> {
  const sdk = ensureCloudinaryConfigured();
  const folder = `amir-fast-food/${params.folder}`;
  const publicId = `${params.folder}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;

  const result = await new Promise<{ secure_url: string; public_id: string }>((resolve, reject) => {
    const stream = sdk.uploader.upload_stream(
      {
        folder,
        public_id: publicId,
        resource_type: 'image',
        type: 'upload',
        format: params.ext,
        overwrite: false,
      },
      (err, res) => {
        if (err || !res?.secure_url) {
          return reject(err || new Error('Cloudinary upload returned empty URL'));
        }
        resolve({ secure_url: res.secure_url, public_id: res.public_id });
      }
    );
    stream.end(params.buffer);
  });

  return { publicUrl: result.secure_url, publicId: result.public_id };
}

export async function uploadRefundProofBufferToCloudinary(params: {
  buffer: Buffer;
  orderId: string;
  ext: 'jpg' | 'png' | 'webp';
}): Promise<{ storedProofRef: string; publicId: string }> {
  const sdk = ensureCloudinaryConfigured();
  const safeOrderPrefix = params.orderId.replace(/[^a-zA-Z0-9-]/g, '');
  const folder = `amir-fast-food/refund-proofs/${safeOrderPrefix}`;
  const publicId = `proof_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;

  const result = await new Promise<{ public_id: string; format: string }>((resolve, reject) => {
    const stream = sdk.uploader.upload_stream(
      {
        folder,
        public_id: publicId,
        resource_type: 'image',
        type: 'authenticated',
        format: params.ext,
        overwrite: false,
      },
      (err, res) => {
        if (err || !res?.public_id) {
          return reject(err || new Error('Cloudinary authenticated upload failed'));
        }
        resolve({ public_id: res.public_id, format: res.format || params.ext });
      }
    );
    stream.end(params.buffer);
  });

  return {
    storedProofRef: `cloudinary:authenticated:${result.format}:${result.public_id}`,
    publicId: result.public_id,
  };
}

export function isCloudinaryProofRef(proofPath: string): boolean {
  return String(proofPath || '').startsWith('cloudinary:authenticated:');
}

export function parseCloudinaryProofRef(proofPath: string): { format: string; publicId: string } | null {
  const match = /^cloudinary:authenticated:([a-z0-9]+):(.+)$/i.exec(String(proofPath || '').trim());
  if (!match) return null;
  return { format: match[1].toLowerCase(), publicId: match[2] };
}

export async function verifyCloudinaryRefundProofExists(proofRef: string, orderId: string): Promise<boolean> {
  const parsed = parseCloudinaryProofRef(proofRef);
  if (!parsed) return false;
  const safeOrderPrefix = orderId.replace(/[^a-zA-Z0-9-]/g, '');
  const expectedPrefix = `amir-fast-food/refund-proofs/${safeOrderPrefix}/`;
  if (!parsed.publicId.startsWith(expectedPrefix) || parsed.publicId.includes('..')) {
    return false;
  }
  const sdk = ensureCloudinaryConfigured();
  try {
    const res = await sdk.api.resource(parsed.publicId, {
      resource_type: 'image',
      type: 'authenticated',
    });
    return Boolean(res?.public_id === parsed.publicId);
  } catch {
    return false;
  }
}

export function createCloudinarySignedProofUrl(proofRef: string, ttlSeconds = 900): string {
  const parsed = parseCloudinaryProofRef(proofRef);
  if (!parsed) {
    throw new UserFacingError('Invalid Cloudinary proof reference.', 'validation');
  }
  const sdk = ensureCloudinaryConfigured();
  const expiresAt = Math.floor(Date.now() / 1000) + Math.max(60, Math.min(3600, ttlSeconds));
  return sdk.utils.private_download_url(parsed.publicId, parsed.format, {
    resource_type: 'image',
    type: 'authenticated',
    expires_at: expiresAt,
  });
}

export async function uploadRemoteUrlToCloudinary(params: {
  sourceUrl: string;
  folder: PublicUploadFolder | 'migrated';
  publicIdHint?: string;
}): Promise<{ secureUrl: string; publicId: string }> {
  const sdk = ensureCloudinaryConfigured();
  const folder = `amir-fast-food/${params.folder}`;
  const res = await sdk.uploader.upload(params.sourceUrl, {
    folder,
    ...(params.publicIdHint ? { public_id: params.publicIdHint } : {}),
    resource_type: 'image',
    type: 'upload',
    overwrite: true,
    unique_filename: true,
  });
  return { secureUrl: res.secure_url, publicId: res.public_id };
}
