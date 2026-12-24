// Bật rate limit với ngưỡng nhỏ cho file test này (mỗi file test chạy trong process riêng).
process.env.RATE_LIMIT_ENABLED = 'true';
process.env.RATE_LIMIT_AUTH_PER_15MIN = '3';
process.env.RATE_LIMIT_OTP_PER_15MIN = '2';
