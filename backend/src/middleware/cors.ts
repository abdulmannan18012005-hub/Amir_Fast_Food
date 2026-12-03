import cors, { type CorsOptions } from 'cors';
import type { RequestHandler } from 'express';
import { env } from '../config/env.js';

export function isOriginAllowed(origin: string | undefined): boolean {
  if (!origin) return true; // Non-browser curl / server-to-server / healthchecks
  const normalized = origin.trim().replace(/\/+$/, '');
  if (env.allowedOrigins.includes(normalized)) {
    return true;
  }
  const previewRegex = env.vercelPreviewRegex;
  if (previewRegex && previewRegex.test(normalized)) {
    return true;
  }
  return false;
}

export function createCorsMiddleware(): RequestHandler {
  const options: CorsOptions = {
    origin(origin, callback) {
      if (isOriginAllowed(origin)) {
        return callback(null, true);
      }
      return callback(new Error(`Origin not allowed by CORS: ${origin}`));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Requested-With',
      'X-Turnstile-Token',
      'X-Webhook-Signature',
      'X-Outbox-Secret',
    ],
    exposedHeaders: ['Content-Length', 'X-Request-Id'],
    maxAge: 600,
  };

  return cors(options);
}
