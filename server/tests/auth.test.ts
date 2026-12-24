import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import md5 from 'md5';
import type { Express } from 'express';
import { setupApp, teardownApp, resetState, createAdmin, loginAdmin } from './helpers';
import User from '../models/user.model';
import Account from '../models/account.model';
import Role from '../models/role.model';
import ForgotPassword from '../models/forgot-password.model';

let app: Express;

before(async () => {
    app = await setupApp();
});
after(teardownApp);
beforeEach(resetState);

describe('Client auth & session hardening', () => {
    it('register lưu mật khẩu bằng bcrypt, chuẩn hóa email lowercase, set cookie httpOnly, tạo verifyToken', async () => {
        const res = await request(app)
            .post('/api/v1/auth/register')
            .send({ fullName: 'A', email: '  User@Test.COM ', password: 'Password1' });
        assert.equal(res.status, 201);
        assert.equal(res.body.data.email, 'user@test.com');
        assert.equal(res.body.data.password, undefined);
        assert.equal(res.body.data.tokenUser, undefined);
        assert.equal(res.body.data.verifyToken, undefined);
        assert.match(String(res.headers['set-cookie']), /tokenUser=.*HttpOnly/i);

        const user = await User.findOne({ email: 'user@test.com' });
        assert.match(user!.password!, /^\$2[aby]\$/);
        assert.equal(user!.emailVerified, false);
        assert.ok(user!.verifyToken);

        // Xác thực email
        const verify = await request(app).post('/api/v1/auth/verify-email').send({ token: user!.verifyToken });
        assert.equal(verify.status, 200);
        assert.equal(verify.body.data.emailVerified, true);
    });

    it('validate: email sai định dạng → 400, mật khẩu ngắn → 400, email trùng không phân biệt hoa thường → 409', async () => {
        assert.equal((await request(app).post('/api/v1/auth/register').send({ fullName: 'A', email: 'not-email', password: 'Password1' })).status, 400);
        assert.equal((await request(app).post('/api/v1/auth/register').send({ fullName: 'A', email: 'a@test.com', password: '123' })).status, 400);
        assert.equal((await request(app).post('/api/v1/auth/register').send({ fullName: 'A', email: 'a@test.com', password: 'Password1' })).status, 201);
        assert.equal((await request(app).post('/api/v1/auth/register').send({ fullName: 'B', email: 'A@TEST.COM', password: 'Password2' })).status, 409);
    });

    it('user cũ (md5) đăng nhập được và được nâng cấp sang bcrypt', async () => {
        await new User({ fullName: 'Old', email: 'old@test.com', password: md5('oldpass') }).save();
        assert.equal((await request(app).post('/api/v1/auth/login').send({ email: 'old@test.com', password: 'nope' })).status, 401);
        assert.equal((await request(app).post('/api/v1/auth/login').send({ email: 'old@test.com', password: 'oldpass' })).status, 200);
        const user = await User.findOne({ email: 'old@test.com' });
        assert.match(user!.password!, /^\$2[aby]\$/);
        assert.equal((await request(app).post('/api/v1/auth/login').send({ email: 'old@test.com', password: 'oldpass' })).status, 200);
    });

    it('tài khoản bị khóa mất hiệu lực phiên ngay lập tức (không dùng được cookie cũ)', async () => {
        const agent = request.agent(app);
        await agent.post('/api/v1/auth/register').send({ fullName: 'L', email: 'l@test.com', password: 'Password1' });
        assert.equal((await agent.get('/api/v1/auth/me')).body.data.email, 'l@test.com');

        await User.updateOne({ email: 'l@test.com' }, { status: 'inactive' });
        assert.equal((await agent.get('/api/v1/auth/me')).body.data, null);
        assert.equal((await agent.get('/api/v1/favorite-songs')).status, 403);
        assert.equal((await request(app).post('/api/v1/auth/login').send({ email: 'l@test.com', password: 'Password1' })).status, 403);
    });

    it('logout xoay tokenUser trên server → cookie cũ vô hiệu', async () => {
        const reg = await request(app).post('/api/v1/auth/register').send({ fullName: 'M', email: 'm@test.com', password: 'Password1' });
        const cookie = reg.headers['set-cookie'];
        assert.equal((await request(app).get('/api/v1/auth/me').set('Cookie', cookie)).body.data.email, 'm@test.com');
        await request(app).post('/api/v1/auth/logout').set('Cookie', cookie);
        // Dùng lại cookie cũ sau logout → không còn hợp lệ
        assert.equal((await request(app).get('/api/v1/auth/me').set('Cookie', cookie)).body.data, null);
    });

    it('quên mật khẩu: OTP dùng 1 lần → reset xoay token → đăng nhập bằng mật khẩu mới', async () => {
        await new User({ fullName: 'F', email: 'f@test.com', password: md5('oldpass') }).save();
        assert.equal((await request(app).post('/api/v1/auth/password/forgot').send({ email: 'f@test.com' })).status, 200);
        const otp = (await ForgotPassword.findOne({ email: 'f@test.com' }))!.otp!;
        assert.match(otp, /^\d{6}$/);

        const agent = request.agent(app);
        assert.equal((await agent.post('/api/v1/auth/password/otp').send({ email: 'f@test.com', otp })).status, 200);
        assert.equal((await request(app).post('/api/v1/auth/password/otp').send({ email: 'f@test.com', otp })).status, 400);

        assert.equal((await agent.post('/api/v1/auth/password/reset').send({ password: 'newpass1', confirmPassword: 'newpass2' })).status, 400);
        assert.equal((await agent.post('/api/v1/auth/password/reset').send({ password: 'newpass1', confirmPassword: 'newpass1' })).status, 200);
        assert.equal((await request(app).post('/api/v1/auth/login').send({ email: 'f@test.com', password: 'newpass1' })).status, 200);
    });

    it('user tự sửa hồ sơ + đổi mật khẩu', async () => {
        const agent = request.agent(app);
        await agent.post('/api/v1/auth/register').send({ fullName: 'User A', email: 'ua@test.com', password: 'Password1' });

        const upd = await agent.patch('/api/v1/auth/me').field('fullName', 'User Updated').field('phone', '0901234567');
        assert.equal(upd.status, 200);
        assert.equal(upd.body.data.fullName, 'User Updated');
        assert.equal(upd.body.data.phone, '0901234567');

        assert.equal(
            (await agent.patch('/api/v1/auth/password/change').send({ currentPassword: 'wrong', newPassword: 'Password2', confirmPassword: 'Password2' })).status,
            400
        );
        assert.equal(
            (await agent.patch('/api/v1/auth/password/change').send({ currentPassword: 'Password1', newPassword: 'Password2', confirmPassword: 'Password2' })).status,
            200
        );
        assert.equal((await request(app).post('/api/v1/auth/login').send({ email: 'ua@test.com', password: 'Password2' })).status, 200);
    });
});

describe('Admin auth, self-protection & deleted role', () => {
    it('login sai → 401, bị khóa → 403, đúng → 200 + permissions', async () => {
        const { email, password } = await createAdmin();
        const locked = await createAdmin({ status: 'inactive' });
        assert.equal((await request(app).post('/api/v1/admin/auth/login').send({ email, password: 'x' })).status, 401);
        assert.equal((await request(app).post('/api/v1/admin/auth/login').send({ email: locked.email, password: locked.password })).status, 403);
        const agent = await loginAdmin(app, email, password);
        const me = await agent.get('/api/v1/admin/auth/me');
        assert.equal(me.status, 200);
        assert.ok(me.body.data.role.permissions.includes('songs_create'));
    });

    it('admin cũ (md5) được nâng cấp sang bcrypt + admin không thể tự khóa/xóa mình + role đã xóa không còn quyền', async () => {
        const a1 = await createAdmin({ legacyMd5: true });
        const agent = await loginAdmin(app, a1.email, a1.password);
        const account = await Account.findOne({ email: a1.email });
        assert.match(account!.password!, /^\$2[aby]\$/);

        // Không thể tự khóa / tự xóa chính mình
        assert.equal((await agent.patch(`/api/v1/admin/accounts/${account!._id}/status/inactive`)).status, 400);
        assert.equal((await agent.delete(`/api/v1/admin/accounts/${account!._id}`)).status, 400);

        // Không thể xóa role đang có tài khoản sử dụng
        assert.equal((await agent.delete(`/api/v1/admin/roles/${a1.role._id}`)).status, 400);

        // Nếu role bị đánh dấu deleted trong DB → admin mất quyền ngay lập tức
        await Role.updateOne({ _id: a1.role._id }, { deleted: true });
        assert.equal((await agent.get('/api/v1/admin/songs')).status, 403);
    });

    it('admin quên mật khẩu qua OTP + tự đổi mật khẩu', async () => {
        const a = await createAdmin();
        assert.equal((await request(app).post('/api/v1/admin/auth/password/forgot').send({ email: a.email })).status, 200);
        const otp = (await ForgotPassword.findOne({ email: a.email, scope: 'admin' }))!.otp!;
        const agent = request.agent(app);
        assert.equal((await agent.post('/api/v1/admin/auth/password/otp').send({ email: a.email, otp })).status, 200);
        assert.equal((await agent.post('/api/v1/admin/auth/password/reset').send({ password: 'NewAdmin1', confirmPassword: 'NewAdmin1' })).status, 200);
        const authed = await loginAdmin(app, a.email, 'NewAdmin1');
        assert.equal(
            (await authed.patch('/api/v1/admin/auth/password/change').send({ currentPassword: 'NewAdmin1', newPassword: 'NewAdmin2', confirmPassword: 'NewAdmin2' })).status,
            200
        );
        await loginAdmin(app, a.email, 'NewAdmin2');
    });
});
