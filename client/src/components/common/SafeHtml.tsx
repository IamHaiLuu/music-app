import DOMPurify from 'dompurify';
import { useMemo } from 'react';

// Link mở tab mới phải có rel="noopener noreferrer" (chống reverse tabnabbing). Đăng ký hook 1 lần ở module scope.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node instanceof Element && node.tagName === 'A' && node.getAttribute('target') === '_blank') {
        node.setAttribute('rel', 'noopener noreferrer');
    }
});

const PURIFY_CONFIG = {
    FORBID_TAGS: ['form', 'input', 'button', 'style', 'iframe'],
    ADD_ATTR: ['target'],
};

/** Thay cho `!{html}` của Pug: render HTML từ TinyMCE nhưng đã sanitize chống XSS. */
export function SafeHtml({ html, className }: { html?: string | null; className?: string }) {
    const clean = useMemo(() => DOMPurify.sanitize(html || '', PURIFY_CONFIG), [html]);
    return <div className={className} dangerouslySetInnerHTML={{ __html: clean }} />;
}
