import { Router } from 'express';
import * as catalog from '../../../controllers/api/v1/admin/catalog.controller';
import * as song from '../../../controllers/api/v1/admin/song.controller';
import * as identity from '../../../controllers/api/v1/admin/identity.controller';
import * as system from '../../../controllers/api/v1/admin/system.controller';
import * as ops from '../../../controllers/api/v1/admin/operations.controller';
import * as report from '../../../controllers/api/v1/admin/report.controller';
import {
    attachAdmin,
    requireAdmin,
    requirePermission as can,
    requireChangeMultiPermission as canChangeMulti,
    requireTrashResourcePermission as canTrashResource,
} from '../../../middlewares/api/auth.middleware';
import { memoryUpload, uploadMedia } from '../../../middlewares/upload/uploadMedia.middleware';
import { authLimiter, otpLimiter } from '../../../middlewares/api/rateLimit.middleware';

const router: Router = Router();

// ---------- Auth (public) ----------
router.post('/auth/login', authLimiter, identity.login);
router.post('/auth/logout', identity.logout);
router.post('/auth/password/forgot', otpLimiter, identity.forgotPassword);
router.post('/auth/password/otp', otpLimiter, identity.otpPassword);
router.post('/auth/password/reset', identity.resetPassword);
// trả data=null khi chưa đăng nhập (giống /auth/me phía client, tránh 401 ở lần tải đầu)
router.get('/auth/me', attachAdmin, identity.me);

// ---------- Mọi route bên dưới yêu cầu đăng nhập admin ----------
router.use(requireAdmin);

const personAvatar = uploadMedia([{ name: 'avatar', prefix: 'avatars/', kind: 'image' }]);
const coverUpload = uploadMedia([{ name: 'avatar', prefix: 'covers/', kind: 'image' }]);
const songMedia = uploadMedia([
    { name: 'avatar', prefix: 'covers/', kind: 'image' },
    { name: 'audio', prefix: 'songs/', kind: 'audio' },
]);
const logoUpload = uploadMedia([{ name: 'logo', prefix: 'branding/', kind: 'image' }]);

router.patch('/auth/me', ...personAvatar, identity.updateMe);
router.patch('/auth/password/change', identity.changePassword);
router.get('/dashboard', identity.dashboard);

// ---------- Topics ----------
router.get('/topics', can('topics_view'), catalog.topicIndex);
router.post('/topics', can('topics_create'), ...coverUpload, catalog.topicCreate);
router.patch('/topics/change-multi', canChangeMulti('topics'), catalog.topicChangeMulti);
router.get('/topics/:id', can('topics_view'), catalog.topicDetail);
router.patch('/topics/:id', can('topics_edit'), ...coverUpload, catalog.topicEdit);
router.patch('/topics/:id/status/:status', can('topics_edit'), catalog.topicChangeStatus);
router.delete('/topics/:id', can('topics_delete'), catalog.topicDelete);

// ---------- Singers ----------
router.get('/singers', can('singers_view'), catalog.singerIndex);
router.post('/singers', can('singers_create'), ...personAvatar, catalog.singerCreate);
router.patch('/singers/change-multi', canChangeMulti('singers'), catalog.singerChangeMulti);
router.get('/singers/:id', can('singers_view'), catalog.singerDetail);
router.patch('/singers/:id', can('singers_edit'), ...personAvatar, catalog.singerEdit);
router.patch('/singers/:id/status/:status', can('singers_edit'), catalog.singerChangeStatus);
router.delete('/singers/:id', can('singers_delete'), catalog.singerDelete);

// ---------- Albums ----------
router.get('/albums', can('albums_view'), ops.albumIndex);
router.post('/albums', can('albums_create'), ...coverUpload, ops.albumCreate);
router.patch('/albums/change-multi', canChangeMulti('albums'), ops.albumChangeMulti);
router.get('/albums/:id', can('albums_view'), ops.albumDetail);
router.patch('/albums/:id', can('albums_edit'), ...coverUpload, ops.albumEdit);
router.patch('/albums/:id/status/:status', can('albums_edit'), ops.albumChangeStatus);
router.delete('/albums/:id', can('albums_delete'), ops.albumDelete);

// ---------- Songs ----------
router.get('/songs', can('songs_view'), song.index);
router.get('/songs/form-options', can('songs_create', 'songs_edit'), song.formOptions);
router.get('/songs/lrc-worker/status', can('songs_create', 'songs_edit'), song.lrcWorkerStatus);
router.get('/songs/lookup-lrc', can('songs_create', 'songs_edit'), song.lookupLrc);
router.post('/songs/parse-metadata', can('songs_create', 'songs_edit'), memoryUpload.single('audio'), song.parseMetadata);
router.post('/songs/generate-lrc', can('songs_create', 'songs_edit'), memoryUpload.single('audio'), song.generateLrc);
router.post('/songs/auto-lrc', can('songs_create', 'songs_edit'), memoryUpload.single('audio'), song.autoLrc);
router.post('/songs', can('songs_create'), ...songMedia, song.create);
router.patch('/songs/change-multi', canChangeMulti('songs'), song.changeMulti);
router.get('/songs/:id', can('songs_view'), song.detail);
router.patch('/songs/:id', can('songs_edit'), ...songMedia, song.edit);
router.patch('/songs/:id/status/:status', can('songs_edit'), song.changeStatus);
router.post('/songs/:id/generate-waveform', can('songs_edit'), song.generateWaveform);
router.post('/songs/:id/generate-karaoke', can('songs_edit'), song.generateKaraoke);
router.delete('/songs/:id', can('songs_delete'), song.remove);

// ---------- Comments & Reports ----------
router.get('/comments', can('comments_view'), ops.commentIndex);
router.patch('/comments/:id/status/:status', can('comments_delete'), ops.commentChangeStatus);
router.delete('/comments/:id', can('comments_delete'), ops.commentDelete);

router.get('/reports', can('reports_view', 'comments_view'), report.index);
router.patch('/reports/:id', can('reports_manage', 'comments_delete'), report.update);

// ---------- Accounts (admin) ----------
router.get('/accounts', can('accounts_view'), identity.accountIndex);
router.post('/accounts', can('accounts_create'), ...personAvatar, identity.accountCreate);
router.get('/accounts/:id', can('accounts_view'), identity.accountDetail);
router.patch('/accounts/:id', can('accounts_edit'), ...personAvatar, identity.accountEdit);
router.patch('/accounts/:id/status/:status', can('accounts_edit'), identity.accountChangeStatus);
router.delete('/accounts/:id', can('accounts_delete'), identity.accountDelete);

// ---------- Roles ----------
router.get('/roles', can('roles_view', 'roles_permissions', 'accounts_create', 'accounts_edit'), system.roleIndex);
router.post('/roles', can('roles_create'), system.roleCreate);
router.patch('/roles/permissions', can('roles_permissions'), system.rolePermissions);
router.get('/roles/:id', can('roles_view'), system.roleDetail);
router.patch('/roles/:id', can('roles_edit'), system.roleEdit);
router.delete('/roles/:id', can('roles_delete'), system.roleDelete);

// ---------- Users (khách hàng) ----------
router.get('/users', can('users_view'), identity.userIndex);
router.post('/users', can('users_create'), ...personAvatar, identity.userCreate);
router.get('/users/:id', can('users_view'), identity.userDetail);
router.patch('/users/:id', can('users_edit'), ...personAvatar, identity.userEdit);
router.patch('/users/:id/status/:status', can('users_edit'), identity.userChangeStatus);
router.delete('/users/:id', can('users_delete'), identity.userDelete);

// ---------- Trash & Restore ----------
router.get('/trash', can('trash'), ops.trashIndex);
router.post('/trash/:resource/:id/restore', can('trash'), canTrashResource, ops.trashRestore);
router.delete('/trash/empty', can('trash'), canTrashResource, ops.trashEmpty);
router.delete('/trash/:resource/:id/permanent', can('trash'), canTrashResource, ops.trashPermanentDelete);

// ---------- Audit Logs ----------
router.get('/audit-logs', can('audit_view'), ops.auditLogIndex);

// ---------- Settings ----------
router.get('/settings/general', can('setting'), system.settingGeneral);
router.patch('/settings/general', can('setting'), ...logoUpload, system.settingGeneralPatch);

export const adminApiRouter: Router = router;
