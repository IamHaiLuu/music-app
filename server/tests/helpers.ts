import mongoose from 'mongoose';
import md5 from 'md5';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { mockClient } from 'aws-sdk-client-mock';
import { S3Client, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import type { Express } from 'express';
import { createApp } from '../index';
import Account from '../models/account.model';
import Role from '../models/role.model';
import { hashPassword } from '../helpers/password';
import { PERMISSION_GROUPS } from '../types/api';

/** Mock toàn bộ lệnh S3 (MinIO) – kiểm tra được object nào được upload/xóa. */
export const s3Mock = mockClient(S3Client);

export const ALL_PERMISSIONS: string[] = PERMISSION_GROUPS.flatMap((g) => g.items.map((i) => i.key));

let mongo: MongoMemoryServer | null = null;

export const setupApp = async (): Promise<Express> => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    s3Mock.reset();
    s3Mock.onAnyCommand().resolves({});
    return createApp();
};

export const teardownApp = async (): Promise<void> => {
    await mongoose.disconnect();
    await mongo?.stop();
    s3Mock.restore();
};

export const resetState = async (): Promise<void> => {
    await mongoose.connection.db!.dropDatabase();
    s3Mock.resetHistory();
};

export const uploadedKeys = (): string[] =>
    s3Mock.commandCalls(PutObjectCommand).map((c) => String(c.args[0].input.Key));

export const deletedKeys = (): string[] =>
    s3Mock.commandCalls(DeleteObjectCommand).map((c) => String(c.args[0].input.Key));

/** Tạo role + tài khoản admin. legacyMd5=true để giả lập dữ liệu cũ. */
export const createAdmin = async (opts: { email?: string; password?: string; permissions?: string[]; legacyMd5?: boolean; status?: string } = {}) => {
    const email = opts.email ?? `admin${Date.now()}${Math.random().toString(16).slice(2, 6)}@test.com`;
    const password = opts.password ?? 'Secret123!';
    const role = await new Role({ title: `Role ${email}`, permissions: opts.permissions ?? ALL_PERMISSIONS }).save();
    await new Account({
        fullName: 'Admin',
        email,
        password: opts.legacyMd5 ? md5(password) : await hashPassword(password),
        role_id: String(role._id),
        status: opts.status ?? 'active',
    }).save();
    return { email, password, role };
};

export const loginAdmin = async (app: Express, email: string, password: string) => {
    const agent = request.agent(app);
    const res = await agent.post('/api/v1/admin/auth/login').send({ email, password });
    if (res.status !== 200) throw new Error(`Admin login failed: ${res.status} ${JSON.stringify(res.body)}`);
    return agent;
};

export const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
);

export const WAV = (() => {
    const samples = 2205;
    const buf = Buffer.alloc(44 + samples * 2);
    buf.write('RIFF', 0);
    buf.writeUInt32LE(36 + samples * 2, 4);
    buf.write('WAVEfmt ', 8);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(22050, 24);
    buf.writeUInt32LE(44100, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write('data', 36);
    buf.writeUInt32LE(samples * 2, 40);
    return buf;
})();
