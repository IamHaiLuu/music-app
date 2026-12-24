import './env-ratelimit';
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import type { Express } from 'express';
import { setupApp, teardownApp, resetState } from './helpers';

let app: Express;

before(async () => {
    app = await setupApp();
});
after(teardownApp);
beforeEach(resetState);

describe('Security & ops', () => {
    it('security headers (helmet), ẩn x-powered-by', async () => {
        const res = await request(app).get('/api/v1/health');
        assert.equal(res.status, 200);
        assert.equal(res.headers['x-powered-by'], undefined);
        assert.equal(res.headers['x-content-type-options'], 'nosniff');
        assert.ok(res.headers['strict-transport-security'] || res.headers['x-frame-options']);
    });

    it('/health/ready kiểm tra Mongo + MinIO', async () => {
        const res = await request(app).get('/api/v1/health/ready');
        assert.equal(res.status, 200);
        assert.deepEqual(res.body.data, { mongo: true, storage: true });
    });

    it('endpoint không tồn tại → 404 JSON chuẩn', async () => {
        const res = await request(app).get('/api/v1/nope');
        assert.equal(res.status, 404);
        assert.equal(res.body.success, false);
    });

    it('JSON hỏng → 400, body quá lớn → 413/400', async () => {
        const bad = await request(app).post('/api/v1/auth/login').set('Content-Type', 'application/json').send('{"email":');
        assert.equal(bad.status, 400);
        const big = await request(app)
            .post('/api/v1/auth/register')
            .send({ fullName: 'x'.repeat(2 * 1024 * 1024), email: 'a@b.c', password: 'p' });
        assert.ok([400, 413].includes(big.status), `status ${big.status}`);
    });

    it('rate limit login: chỉ đếm lần thất bại, vượt ngưỡng → 429', async () => {
        for (let i = 0; i < 3; i++) {
            const res = await request(app).post('/api/v1/auth/login').send({ email: 'nobody@test.com', password: 'x' });
            assert.equal(res.status, 401);
        }
        const blocked = await request(app).post('/api/v1/auth/login').send({ email: 'nobody@test.com', password: 'x' });
        assert.equal(blocked.status, 429);
        assert.equal(blocked.body.success, false);
        assert.ok(blocked.headers['ratelimit'] || blocked.headers['ratelimit-policy']);
    });

    it('rate limit OTP chống brute-force', async () => {
        const statuses: number[] = [];
        for (let i = 0; i < 3; i++) {
            statuses.push((await request(app).post('/api/v1/auth/password/otp').send({ email: 'x@test.com', otp: '123456' })).status);
        }
        assert.deepEqual(statuses, [400, 400, 429]);
    });

    it('CORS cho origin frontend kèm credentials', async () => {
        const res = await request(app).get('/api/v1/health').set('Origin', 'http://localhost:5173');
        assert.equal(res.headers['access-control-allow-origin'], 'http://localhost:5173');
        assert.equal(res.headers['access-control-allow-credentials'], 'true');
    });
});
