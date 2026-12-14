import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { createApiRouter } from './src/server/routes.ts';
import { store } from './src/server/store.ts';
import { handleSendNotificationRequest } from './api/send-notification.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  // Muat data dari Supabase sebelum membuka akses API
  await store.init();

  const app = express();
  const PORT =
    process.env.NODE_ENV !== 'production' ||
    (process.env.NGINX_PORT && process.env.PORT === process.env.NGINX_PORT)
      ? Number(process.env.DEFAULT_APP_PORT) || 3000
      : Number(process.env.PORT) || 3000;

  app.disable('x-powered-by');
  app.use(express.json({ limit: '5mb' }));

  // Baseline security headers (omits X-Frame-Options to remain compatible with embedded previews)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  // Server-side FCM multicast endpoint (mirrors Vercel serverless route)
  app.post('/api/send-notification', (req, res) => {
    void handleSendNotificationRequest(req, res);
  });

  // Mount RBAC-protected Pesantren API
  app.use('/api', createApiRouter());

  // 404 JSON fallback for unknown /api routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.use('/portal', express.static(distPath));
    app.get('*', (req, res) => {
      if (/\.(?:js|mjs|css|map|png|jpg|jpeg|svg|webp|ico|woff2?|json)$/i.test(req.path)) {
        res.status(404).end();
        return;
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`PORTAL AL-HIKAM — Pondok Pesantren Al-Hikam Kemayoran running on http://localhost:${PORT}`);
  });

  // Pastikan data terakhir tersimpan ke Supabase sebelum server mati/restart
  const shutdown = async () => {
    await store.flushNow();
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});