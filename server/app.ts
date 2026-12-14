import fs from 'fs';
import path from 'path';
import express from 'express';
import Database from 'better-sqlite3';
import { AppConfig } from './config';
import { createApiRouter } from './routes/api';

export function createExpressApp(db: Database.Database, config: AppConfig): express.Express {
  const app = express();
  if (config.trustProxy) {
    app.set('trust proxy', 1);
  }
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(express.json({ limit: '5mb' }));

  app.use('/api', createApiRouter(db, config));

  // Serve compiled Vite static bundle when SERVE_STATIC_DIST=true or NODE_ENV=production
  const distDir = path.resolve(process.cwd(), 'dist');
  const shouldServeStatic = config.serveStaticDist ?? config.nodeEnv === 'production';
  if (shouldServeStatic && fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}
