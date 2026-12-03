export type ErrorCode =
  | 'auth'
  | 'rate_limited'
  | 'device_limit_reached'
  | 'shop_closed'
  | 'tid_duplicate'
  | 'payment_unverified'
  | 'cancellation_ineligible'
  | 'unauthorized'
  | 'validation'
  | 'price_changed'
  | 'idempotency_conflict'
  | 'turnstile_failed'
  | 'db_migration_needed';

export class UserFacingError extends Error {
  public isUserFacing = true;
  public code: ErrorCode;
  public httpStatus: number;
  constructor(message: string, code: ErrorCode = 'validation', httpStatus?: number) {
    super(message);
    this.name = 'UserFacingError';
    this.code = code;
    this.httpStatus = httpStatus || defaultStatusForCode(code);
  }
}

function defaultStatusForCode(code: ErrorCode): number {
  switch (code) {
    case 'auth':
    case 'unauthorized':
      return 401;
    case 'turnstile_failed':
      return 403;
    case 'rate_limited':
    case 'device_limit_reached':
      return 429;
    case 'shop_closed':
    case 'tid_duplicate':
    case 'payment_unverified':
    case 'cancellation_ineligible':
    case 'price_changed':
    case 'idempotency_conflict':
      return 409;
    case 'db_migration_needed':
      return 503;
    default:
      return 400;
  }
}

export const GENERIC_ERROR = 'We could not complete that right now. Please try again in a moment, or call us on 0301 4265785.';

export function toSafeError(err: unknown, fallback = GENERIC_ERROR): string {
  if (err instanceof UserFacingError || (err as any)?.isUserFacing) {
    return (err as Error).message;
  }
  console.error('[Server Error Hidden]:', err instanceof Error ? err.stack : err);
  return fallback;
}
