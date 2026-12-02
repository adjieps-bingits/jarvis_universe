import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { closeDb, getDb } from './src/server/db/database';
import { seedInitialData } from './src/server/db/seed';
import { requestIdMiddleware, sendApiError } from './src/server/security/authMiddleware';
import { authRoutes } from './src/server/routes/authRoutes';
import { providerRoutes } from './src/server/routes/providerRoutes';
import { knowledgeRoutes } from './src/server/routes/knowledgeRoutes';
import { toolRoutes } from './src/server/routes/toolRoutes';
import { agentRoutes } from './src/server/routes/agentRoutes';
import { v1Routes } from './src/server/routes/v1Routes';
import { opsRoutes } from './src/server/routes/opsRoutes';
import { widgetRoutes } from './src/server/routes/widgetRoutes';

const portArgIdx = process.argv.indexOf('--port');
const cliPort = portArgIdx !== -1 && process.argv[portArgIdx + 1] ? Number(process.argv[portArgIdx + 1]) : null;
const hostArgIdx = process.argv.indexOf('--host');
const cliHost = hostArgIdx !== -1 && process.argv[hostArgIdx + 1] ? process.argv[hostArgIdx + 1] : null;

const PORT = cliPort || Number(process.env.PORT || 3000);
const HOST = cliHost || process.env.HOST || '0.0.0.0';
const isProduction = process.env.NODE_ENV === 'production';

// Simple bounded in-memory sliding-window rate limiter per IP for API abuse prevention
const rateWindowMap = new Map<string, { count: number; resetAt: number }>();
function rateLimiter(req: express.Request, res: express.Response, next: express.NextFunction): void {
  const key = req.ip || 'unknown';
  const now = Date.now();
  const entry = rateWindowMap.get(key);
  if (!entry || entry.resetAt < now) {
    rateWindowMap.set(key, { count: 1, resetAt: now + 60_000 });
    next();
    return;
  }
  entry.count += 1;
  if (entry.count > 300) {
    sendApiError(res, 429, 'RATE_LIMIT_EXCEEDED', 'Too many requests; please retry shortly.', true);
    return;
  }
  next();
}

async function bootstrap() {
  // Initialize persistent SQLite database & seed synthetic demo tenant
  getDb();
  seedInitialData();

  const app = express();
  app.set('trust proxy', 1);

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(requestIdMiddleware);
  app.use(express.json({ limit: '20mb' }));
  app.use('/api', rateLimiter);

  // CORS handling for public widget & v1 REST API
  app.use('/api', (req, res, next) => {
    const origin = req.header('origin');
    if (req.path.startsWith('/widget/') && origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    } else if (req.path.startsWith('/v1/') && origin) {
      // Allow authenticated Bearer calls from approved clients without wildcard cookie credentials
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-API-Key, X-Request-Id');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Mount JARVIS modular API routes
  app.use('/api', authRoutes);
  app.use('/api', providerRoutes);
  app.use('/api', knowledgeRoutes);
  app.use('/api', toolRoutes);
  app.use('/api', agentRoutes);
  app.use('/api', v1Routes);
  app.use('/api', opsRoutes);
  app.use('/', widgetRoutes);

  // Global API 404 handler (prevent returning HTML for unknown /api routes)
  app.use('/api', (_req, res) => {
    sendApiError(res, 404, 'ENDPOINT_NOT_FOUND', 'Requested API endpoint does not exist.');
  });

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build artifacts not found. Run npm run build.');
      }
    });
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(`[JARVIS] Server running on http://${HOST}:${PORT} (${isProduction ? 'production' : 'development'})`);
  });

  const shutdown = () => {
    console.log('[JARVIS] Shutting down gracefully...');
    server.close(() => {
      closeDb();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('[JARVIS] Fatal startup error:', err);
  process.exit(1);
});
