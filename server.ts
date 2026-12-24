/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './server/app.ts';
import { loadServerEnv } from './server/config/env.ts';
import { closePool, isDatabaseConfigured } from './server/db/pool.ts';
import { attachWebSocketHub } from './server/ws/hub.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer(): Promise<void> {
  const env = loadServerEnv();
  const app = createApp();
  const httpServer = createServer(app);
  const wsHub = attachWebSocketHub(httpServer, env.demoMatchId);

  if (env.nodeEnv !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexHtmlPath = path.join(distDir, 'index.html');

    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
          next();
          return;
        }
        res.sendFile(indexHtmlPath);
      });
    } else {
      console.warn('[server] Production dist/ directory not found. Run "npm run build" first.');
    }
  }

  let isShuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`[server] Received ${signal}, shutting down...`);
    try {
      await wsHub.close();
      await new Promise<void>((resolve, reject) => {
        httpServer.close((err) => (err ? reject(err) : resolve()));
      });
      await closePool();
    } catch (error) {
      console.error('[server] Error during shutdown:', error);
    } finally {
      process.exit(0);
    }
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  httpServer.listen(env.port, '0.0.0.0', () => {
    const dbState = isDatabaseConfigured(env) ? 'configured' : 'not configured (Stage 0)';
    console.log(
      `[server] Krikbuzz Live listening on http://0.0.0.0:${env.port} (${env.nodeEnv}) · DB: ${dbState}`,
    );
  });
}

startServer().catch((error: unknown) => {
  console.error('[server] Fatal startup error:', error);
  process.exit(1);
});
