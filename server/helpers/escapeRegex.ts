/** Escape ký tự đặc biệt để keyword người dùng nhập an toàn khi đưa vào RegExp (chống 500/ReDoS). */
export const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
