import nodeMailer from 'nodemailer';

interface MailOptions {
    from: string;
    to: string;
    subject: string;
    html: string;
}

export const sendMail = async (email: string, subject: string, html: string): Promise<void> => {
    const user = process.env.EMAIL_USER;
    const pass = process.env.EMAIL_PASS;

    // Chưa cấu hình email: không gọi SMTP (tránh lỗi EAUTH); ở môi trường dev in nội dung ra log để test OTP
    if (!user || !pass) {
        console.warn(`[mail] EMAIL_USER/EMAIL_PASS chưa cấu hình – bỏ qua gửi "${subject}" tới ${email}`);
        if (process.env.NODE_ENV === 'development') {
            console.warn(`[mail] (dev) nội dung: ${html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}`);
        }
        return;
    }

    const transporter = nodeMailer.createTransport({
        service: 'gmail',
        auth: { user, pass },
    });

    const mailOptions: MailOptions = {
        from: user,
        to: email,
        subject: subject,
        html: html,
    };

    try {
        const info = await transporter.sendMail(mailOptions);
        console.log('Email sent: ' + info.response);
    } catch (error) {
        console.error('[mail] Gửi email thất bại:', error instanceof Error ? error.message : error);
    }
};
