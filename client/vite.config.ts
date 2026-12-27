import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
// @ts-expect-error – package không có type definitions
import prefixer from 'postcss-prefix-selector';

/**
 * CSS cũ (copy nguyên văn từ BackEnd/public) được scope theo file để
 * client/admin/trang con không đè nhau trong SPA mà không phải sửa rule nào.
 */
const LEGACY_SCOPES: Array<[RegExp, string]> = [
    [/styles[\\/]legacy[\\/]client[\\/]songs[\\/]detail\.css$/, '.page-song-detail'],
    [/styles[\\/]legacy[\\/]client[\\/]songs[\\/]songs\.css$/, '.page-songs'],
    [/styles[\\/]legacy[\\/]client[\\/]/, '.client-app'],
    [/styles[\\/]legacy[\\/]admin[\\/]/, '.admin-app'],
];

const scopeFor = (file?: string): string | null => {
    if (!file) return null;
    const hit = LEGACY_SCOPES.find(([re]) => re.test(file));
    return hit ? hit[1] : null;
};

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, process.cwd(), '');
    const apiTarget = env.VITE_PROXY_TARGET || 'http://localhost:3000';
    const mediaTarget = env.VITE_MEDIA_TARGET || 'http://localhost:9000';
    const mediaBucket = env.VITE_MEDIA_BUCKET || 'music-app';

    return {
        plugins: [react()],
        resolve: {
            alias: {
                '@shared': path.resolve(import.meta.dirname, '../shared'),
                '@': path.resolve(import.meta.dirname, 'src'),
            },
        },
        css: {
            postcss: {
                plugins: [
                    prefixer({
                        prefix: '.legacy-scope',
                        transform(_prefix: string, selector: string, _prefixed: string, filePath?: string) {
                            const scope = scopeFor(filePath);
                            if (!scope) return selector;
                            if (/^(html|body)\b/.test(selector)) return selector.replace(/^(html|body)\b/, scope);
                            if (selector.startsWith(':root')) return selector;
                            return `${scope} ${selector}`;
                        },
                    }),
                ],
            },
        },
        server: {
            port: 5173,
            fs: { allow: ['..'] },
            proxy: {
                // Cùng origin trong dev → cookie httpOnly hoạt động không cần cấu hình thêm
                '/api': { target: apiTarget, changeOrigin: true },
                '/socket.io': { target: apiTarget, ws: true, changeOrigin: true },
                // Chặn truy cập trực tiếp audio riêng tư songs/ trong dev giống nginx
                '/media/songs': {
                    target: apiTarget,
                    bypass(_req, res) {
                        res.statusCode = 403;
                        res.end('Forbidden');
                        return true;
                    },
                },
                // Media công khai qua đường dẫn tương đối /media/* (giống nginx trong Docker) → MinIO bucket
                '/media': {
                    target: mediaTarget,
                    changeOrigin: true,
                    rewrite: (p) => p.replace(/^\/media/, `/${mediaBucket}`),
                },
            },
        },
        build: {
            outDir: 'dist',
            sourcemap: false,
            chunkSizeWarningLimit: 900,
            rollupOptions: {
                output: {
                    // Tách vendor React ổn định ra chunk riêng → cache lâu dài giữa các lần deploy
                    manualChunks(id: string) {
                        if (/[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/.test(id)) {
                            return 'vendor-react';
                        }
                        return undefined;
                    },
                },
            },
        },
    };
});
