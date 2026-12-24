import { Response } from 'express';
import AuditLog from '../models/audit-log.model';

/** Ghi nhật ký thao tác quản trị (best-effort, không làm lỗi request chính). */
export const logAudit = async (
    res: Response,
    action: string,
    resource: string,
    resourceId?: string,
    details?: string
): Promise<void> => {
    try {
        const account = res.locals.account;
        if (!account?._id) return;
        await new AuditLog({
            accountId: String(account._id),
            accountName: account.fullName || '',
            accountEmail: account.email || '',
            action,
            resource,
            resourceId: resourceId ? String(resourceId) : undefined,
            details,
        }).save();
    } catch (error) {
        console.error('[audit] Failed to write log:', error instanceof Error ? error.message : error);
    }
};
