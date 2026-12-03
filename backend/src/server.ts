import { env } from './config/env.js';
import { createApp } from './app.js';

const app = createApp();
const server = app.listen(env.port, '0.0.0.0', () => {
  console.log(`[AmirFastFood Backend] Listening on http://0.0.0.0:${env.port} (${env.nodeEnv}, Gemini model: ${env.geminiModel})`);
});

let shuttingDown = false;
function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[AmirFastFood Backend] Received ${signal}, draining active connections...`);
  server.close(err => {
    if (err) {
      console.error('[AmirFastFood Backend] Error during server close:', err);
      process.exit(1);
    }
    process.exit(0);
  });
  setTimeout(() => {
    console.warn('[AmirFastFood Backend] Force exiting after 8s drain timeout.');
    process.exit(0);
  }, 8000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
