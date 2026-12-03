import express from 'express';
import cookieParser from 'cookie-parser';
import { createCorsMiddleware } from './middleware/cors.js';
import { errorHandler, helmetMiddleware, noStoreSensitiveHeaders } from './middleware/security.js';
import { createPublicRouter } from './routes/publicRoutes.js';
import { createAdminRouter } from './routes/adminRoutes.js';
import { createIntegrationRouter } from './routes/integrationRoutes.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(helmetMiddleware);
  app.use(createCorsMiddleware());
  app.use(cookieParser());
  // Keep body ceiling compact (7 MB allows legacy 5 MB base64 fallback uploads; direct Cloudinary uploads send < 2 KB metadata)
  app.use(express.json({ limit: '7mb' }));
  app.use(express.urlencoded({ extended: false, limit: '256kb' }));
  app.use(noStoreSensitiveHeaders);

  app.use('/', createPublicRouter());
  app.use('/api/admin', createAdminRouter());
  app.use('/api/integrations', createIntegrationRouter());

  app.use((_req, res) => {
    res.status(404).json({ success: false, error: 'API route not found.' });
  });

  app.use(errorHandler);
  return app;
}
