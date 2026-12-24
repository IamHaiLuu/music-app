// Copy TinyMCE (self-hosted, không cần API key) vào public/tinymce để RichTextEditor dùng.
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = resolve(root, 'node_modules', 'tinymce');
const dest = resolve(root, 'public', 'tinymce');

if (!existsSync(src)) {
    console.log('[copy-tinymce] tinymce chưa được cài, bỏ qua.');
    process.exit(0);
}

mkdirSync(dest, { recursive: true });
for (const item of ['tinymce.min.js', 'themes', 'models', 'icons', 'skins', 'plugins', 'license.md']) {
    const from = resolve(src, item);
    if (existsSync(from)) cpSync(from, resolve(dest, item), { recursive: true });
}
console.log('[copy-tinymce] Copied TinyMCE to public/tinymce');
