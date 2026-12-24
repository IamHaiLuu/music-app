import mongoose from 'mongoose';
import { env } from './env';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Kết nối MongoDB có retry (Mongo trong Docker có thể khởi động chậm hơn API).
 * Hết số lần thử → throw để process thoát và Docker restart container.
 */
export const connect = async (retries = 10, delayMs = 3000): Promise<void> => {
    if (!env.mongoUrl) throw new Error('MONGO_URL is not defined in environment variables');

    for (let attempt = 1; attempt <= retries; attempt++) {
        try {
            await mongoose.connect(env.mongoUrl, { serverSelectionTimeoutMS: 5000 });
            console.log('MongoDB connected');
            return;
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            console.error(`MongoDB connection attempt ${attempt}/${retries} failed: ${message}`);
            if (attempt === retries) throw error;
            await sleep(delayMs);
        }
    }
};

export const disconnect = async (): Promise<void> => {
    await mongoose.disconnect();
};

export const isConnected = (): boolean => mongoose.connection.readyState === 1;
