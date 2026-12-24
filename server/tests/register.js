// Bootstrap cho `node --test`: chạy TypeScript qua ts-node (transpile-only, typecheck đã có `npm run typecheck`)
process.env.TS_NODE_TRANSPILE_ONLY = 'true';
process.env.TS_NODE_PROJECT = require('path').resolve(__dirname, '..', 'tsconfig.json');
process.env.NODE_ENV = 'test';

// Ghi đè trước khi dotenv đọc BackEnd/.env (dotenv không ghi đè biến đã tồn tại)
const defaults = {
    SESSION_SECRET: 'test-session-secret-0123456789',
    MONGO_URL: 'mongodb://placeholder/test',
    MINIO_PUBLIC_URL: 'http://media.test/music-app',
    MINIO_ENDPOINT: 'http://minio.test:9000',
    MINIO_ACCESS_KEY: 'test',
    MINIO_SECRET_KEY: 'test-secret',
    SERVE_CLIENT: 'false',
    REQUEST_LOG: 'false',
    RATE_LIMIT_ENABLED: 'false',
    SUPER_ADMIN_EMAILS: '',
    BOOTSTRAP_ADMIN_EMAIL: '',
    BOOTSTRAP_ADMIN_PASSWORD: '',
    EMAIL_USER: '',
    EMAIL_PASS: '',
};
for (const [key, value] of Object.entries(defaults)) {
    if (process.env[key] === undefined) process.env[key] = value;
}

require('ts-node/register');
