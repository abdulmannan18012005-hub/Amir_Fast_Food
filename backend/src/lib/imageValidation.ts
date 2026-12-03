import { UserFacingError } from './errors.js';

export const ALLOWED_IMAGE_MIMES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'] as const;
export const ALLOWED_VIDEO_MIMES = ['video/mp4', 'video/webm'] as const;
export const ALLOWED_RAW_MIMES = ['application/pdf'] as const;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_VIDEO_BYTES = 15 * 1024 * 1024; // 15 MB
export const MAX_RAW_BYTES = 5 * 1024 * 1024; // 5 MB

export function detectImageExtension(
  buffer: Buffer,
  mimeType: string,
  minBytes = 32
): 'jpg' | 'png' | 'webp' {
  if (!Buffer.isBuffer(buffer) || buffer.length < minBytes) {
    throw new UserFacingError('Invalid or empty image file. Please select a valid JPG, PNG, or WebP image.', 'validation');
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new UserFacingError('Image is too large. Maximum allowed file size is 5 MB.', 'validation');
  }

  const mime = String(mimeType || '').toLowerCase().trim();
  const isJpegBytes = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPngBytes =
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;
  const isWebpBytes =
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';

  if ((mime === 'image/jpeg' || mime === 'image/jpg') && isJpegBytes) return 'jpg';
  if (mime === 'image/png' && isPngBytes) return 'png';
  if (mime === 'image/webp' && isWebpBytes) return 'webp';

  throw new UserFacingError(
    'Invalid or corrupted image file. Only genuine JPG, PNG, and WebP images are supported (MIME spoofing and non-raster files are rejected).',
    'validation'
  );
}

export function validateSignedUploadPolicy(params: {
  resourceType: 'image' | 'video' | 'raw';
  mimeType: string;
  fileSizeBytes: number;
  fileName?: string;
}): { format: string } {
  const mime = String(params.mimeType || '').toLowerCase().trim();
  const size = Number(params.fileSizeBytes);
  const ext = String(params.fileName || '').split('.').pop()?.toLowerCase() || '';

  if (params.resourceType === 'image') {
    if (!ALLOWED_IMAGE_MIMES.includes(mime as any)) {
      throw new UserFacingError('Only JPG, JPEG, PNG, and WebP images are allowed.', 'validation');
    }
    if (ext && !['jpg', 'jpeg', 'png', 'webp'].includes(ext)) {
      throw new UserFacingError('Unsupported image file extension.', 'validation');
    }
    if (!Number.isFinite(size) || size < 32 || size > MAX_IMAGE_BYTES) {
      throw new UserFacingError('Image size must be between 32 bytes and 5 MB.', 'validation');
    }
    return { format: mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg' };
  }

  if (params.resourceType === 'video') {
    if (!ALLOWED_VIDEO_MIMES.includes(mime as any)) {
      throw new UserFacingError('Only MP4 and WebM videos are allowed.', 'validation');
    }
    if (!Number.isFinite(size) || size < 100 || size > MAX_VIDEO_BYTES) {
      throw new UserFacingError('Video size must be under 15 MB.', 'validation');
    }
    return { format: mime === 'video/webm' ? 'webm' : 'mp4' };
  }

  if (params.resourceType === 'raw') {
    if (!ALLOWED_RAW_MIMES.includes(mime as any)) {
      throw new UserFacingError('Only PDF documents are allowed for raw uploads.', 'validation');
    }
    if (!Number.isFinite(size) || size < 100 || size > MAX_RAW_BYTES) {
      throw new UserFacingError('Document size must be under 5 MB.', 'validation');
    }
    return { format: 'pdf' };
  }

  throw new UserFacingError('Unsupported media resource type.', 'validation');
}
