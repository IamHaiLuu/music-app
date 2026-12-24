import crypto from 'crypto';

const ALPHANUMERIC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const DIGITS = '1234567890';

/** Sinh chuỗi ngẫu nhiên an toàn mật mã (crypto.randomInt) – giữ nguyên định dạng cũ. */
const randomFrom = (characters: string, length: number): string => {
    let result = '';
    for (let i = 0; i < length; i++) {
        result += characters.charAt(crypto.randomInt(characters.length));
    }
    return result;
};

export const generateRandomString = (length: number): string => randomFrom(ALPHANUMERIC, length);

export const generateRandomNumber = (length: number): string => randomFrom(DIGITS, length);
