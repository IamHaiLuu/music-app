import express, { Express } from 'express';
import path from 'path';
import fs from 'fs';
import http from 'http';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';

import { env, validateEnv } from './config/env';
import * as database from './config/database';
import { ensureBucketWithRetry } from './services/minio.service';
import { bootstrapData } from './services/bootstrap.service';
import { attachPartySocket } from './services/party.service';
import { apiV1Router } from './routes/api/v1';
import { originGuard } from './helpers/security';

/** Thư mục gốc của BackEnd (đúng cả khi chạy ts-node lẫn node dist/...) */
const APP_ROOT = process.env.APP_ROOT || process.cwd();

export const createApp = async (): Promise<Express> => {
    const app: Express = express();

    app.disable('x-powered-by');
    app.set('trust proxy', env.trustProxy); // đứng sau nginx → IP thật cho rate-limit, cookie secure

    // Security headers. CSP của SPA do nginx đặt.
    app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));

    // CORS: cho phép React dev server (Vite) gọi API kèm cookie
    app.use(cors({ origin: env.clientUrls, credentials: true }));

    if (env.requestLog && !env.isTest) {
        app.use(
            morgan(env.isProd ? 'combined' : 'dev', {
                skip: (req) => req.originalUrl.startsWith('/api/v1/health'),
            })
        );
    }

    app.use(express.json({ limit: '1mb' }));
    app.use(express.urlencoded({ extended: true, limit: '1mb' }));
    app.use(cookieParser(env.sessionSecret));

    // ===================== REST API v1 (React SPA) =====================
    // Chặn request thay đổi dữ liệu từ Origin lạ (bổ sung cho SameSite=Lax)
    app.use('/api', originGuard);
    app.use('/api/v1', apiV1Router);

    // ===================== SPA build (chạy không qua nginx) =====================
    const clientDist = process.env.CLIENT_DIST || path.resolve(APP_ROOT, '..', 'client', 'dist');
    const serveClient = env.serveClient && fs.existsSync(path.join(clientDist, 'index.html'));

    if (serveClient) {
        app.use(express.static(clientDist, { index: false, maxAge: '1h' }));
        app.get('/{*splat}', (req, res) => {
            res.sendFile(path.join(clientDist, 'index.html'));
        });
    }

    return app;
};

const start = async (): Promise<void> => {
    validateEnv();
    await database.connect();
    await bootstrapData();
    void ensureBucketWithRetry();

    const app = await createApp();
    const server = http.createServer(app);
    attachPartySocket(server);
    server.keepAliveTimeout = 65_000; // > timeout keep-alive của nginx/LB

    server.listen(env.port, () => {
        console.log(`Server is running at http://localhost:${env.port}`);
        console.log(`REST API: http://localhost:${env.port}/api/v1`);
        console.log(env.serveClient ? 'Serving React build' : 'API-only mode');
    });

    // Graceful shutdown: docker stop gửi SIGTERM
    let shuttingDown = false;
    const shutdown = (signal: string) => {
        if (shuttingDown) return;
        shuttingDown = true;
        console.log(`${signal} received, shutting down...`);
        const force = setTimeout(() => process.exit(1), 10_000);
        force.unref();
        server.close(async () => {
            await database.disconnect().catch(() => undefined);
            console.log('Shutdown complete');
            process.exit(0);
        });
    };
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
};

process.on('unhandledRejection', (reason) => {
    console.error('[process] Unhandled rejection:', reason);
});

if (require.main === module) {
    start().catch((error) => {
        console.error('[startup] Failed to start server:', error instanceof Error ? error.message : error);
        process.exit(1);
    });
}
