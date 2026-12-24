import Account from '../models/account.model';
import Role from '../models/role.model';
import SettingGeneral from '../models/setting-general.model';
import { env } from '../config/env';
import { hashPassword } from '../helpers/password';
import { PERMISSION_GROUPS } from '../types/api';

const ALL_PERMISSIONS = PERMISSION_GROUPS.flatMap((g) => g.items.map((i) => i.key));

/**
 * Khởi tạo dữ liệu tối thiểu (idempotent – chạy mỗi lần start đều an toàn):
 * - Nếu CHƯA có tài khoản admin nào và có BOOTSTRAP_ADMIN_EMAIL/PASSWORD → tạo role "Quản trị viên" full quyền + tài khoản admin.
 * - Nếu chưa có SettingGeneral → tạo bản ghi mặc định.
 * Không bao giờ ghi đè dữ liệu đã có.
 */
export const bootstrapData = async (): Promise<void> => {
    const { adminPassword, adminName, siteName } = env.bootstrap;
    const adminEmail = env.bootstrap.adminEmail.trim().toLowerCase();

    if (adminEmail && adminPassword) {
        const accountCount = await Account.countDocuments({ deleted: false });
        if (accountCount === 0) {
            let role = await Role.findOne({ title: 'Quản trị viên', deleted: false });
            if (!role) {
                role = await new Role({
                    title: 'Quản trị viên',
                    description: 'Toàn quyền (tạo tự động khi khởi tạo hệ thống)',
                    permissions: ALL_PERMISSIONS,
                }).save();
            }
            await new Account({
                fullName: adminName,
                email: adminEmail,
                password: await hashPassword(adminPassword),
                role_id: String(role._id),
                status: 'active',
            }).save();
            console.log(`[bootstrap] Đã tạo tài khoản admin ${adminEmail}`);
        } else {
            // Bổ sung các quyền mới (album, bình luận, thùng rác, nhật ký...) cho role Quản trị viên mặc định khi nâng cấp hệ thống
            await Role.updateOne(
                { title: 'Quản trị viên', description: 'Toàn quyền (tạo tự động khi khởi tạo hệ thống)', deleted: false },
                { $addToSet: { permissions: { $each: ALL_PERMISSIONS } } }
            );
        }
    }

    const setting = await SettingGeneral.findOne({});
    if (!setting) {
        await new SettingGeneral({ webSiteName: siteName, copyRight: `© ${new Date().getFullYear()} ${siteName}` }).save();
        console.log('[bootstrap] Đã tạo cài đặt chung mặc định');
    }
};
