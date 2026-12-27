import { Router } from 'express';
import { clientApiRouter } from './client.route';
import { adminApiRouter } from './admin.route';
import * as media from '../../../controllers/api/v1/client/media.controller';
import { attachAdmin } from '../../../middlewares/api/auth.middleware';
import { apiNotFound, apiErrorHandler } from '../../../middlewares/api/error.middleware';
import { apiLimiter } from '../../../middlewares/api/rateLimit.middleware';
import { ok, fail } from '../../../helpers/response';
import { isConnected } from '../../../config/database';
import { checkStorage } from '../../../services/minio.service';

const router: Router = Router();

// Liveness: process còn sống
router.get('/health', (req, res) => {
    ok(res, { status: 'ok', time: new Date().toISOString(), uptime: Math.round(process.uptime()) });
});

// Readiness: MongoDB + MinIO sẵn sàng (dùng cho Docker healthcheck / load balancer)
router.get('/health/ready', async (req, res) => {
    const [mongo, storage] = [isConnected(), await checkStorage()];
    const data = { mongo, storage };
    if (mongo && storage) ok(res, data, 'ready');
    else fail(res, 503, `not ready (mongo=${mongo}, storage=${storage})`);
});

// Stream audio riêng tư có chữ ký ngắn hạn (đặt trước apiLimiter để tua/Range không chạm giới hạn chung)
router.get('/media/songs/:id/:kind', attachAdmin, media.streamSongMedia);

router.use(apiLimiter);

router.use('/admin', adminApiRouter);
router.use('/', clientApiRouter);

router.use(apiNotFound);
router.use(apiErrorHandler);

export const apiV1Router: Router = router;
