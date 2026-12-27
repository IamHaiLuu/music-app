import { Router } from 'express';
import * as music from '../../../controllers/api/v1/client/music.controller';
import * as media from '../../../controllers/api/v1/client/media.controller';
import * as auth from '../../../controllers/api/v1/client/auth.controller';
import * as community from '../../../controllers/api/v1/client/community.controller';
import * as engagement from '../../../controllers/api/v1/client/engagement.controller';
import { attachUser, requireUser } from '../../../middlewares/api/auth.middleware';
import { authLimiter, otpLimiter } from '../../../middlewares/api/rateLimit.middleware';
import { uploadMedia } from '../../../middlewares/upload/uploadMedia.middleware';

const router: Router = Router();

router.use(attachUser);

const userAvatar = uploadMedia([{ name: 'avatar', prefix: 'avatars/', kind: 'image' }]);
const playlistCover = uploadMedia([{ name: 'avatar', prefix: 'covers/', kind: 'image' }]);

// ---------- Music & Browse ----------
router.get('/home', music.home);
router.get('/topics', music.topics);
router.get('/topics/:slugTopic/songs', music.songsByTopic);
router.get('/singers', music.singers);
router.get('/singers/:slugOrId', music.singerDetail);
router.patch('/singers/:idSinger/follow', requireUser, music.toggleFollowSinger);
router.get('/albums', music.albums);
router.get('/albums/:slugOrId', music.albumDetail);
router.get('/charts', music.charts);

router.get('/songs/:idSong/stream-url', media.refreshSongStreamUrl);
router.get('/songs/:idSong/related', music.relatedSongs);
router.get('/songs/:idSong/comments', community.commentsBySong);
router.post('/songs/:idSong/comments', requireUser, community.commentCreate);
router.delete('/comments/:id', requireUser, community.commentDelete);

router.get('/songs/:slugSong', music.songDetail);
router.patch('/songs/:idSong/like/:typeLike', requireUser, music.like);
router.patch('/songs/:idSong/favorite/:typeFavorite', requireUser, music.favorite);
router.patch('/songs/:idSong/listen', music.listen);

router.get('/favorite-songs', requireUser, music.favoriteSongs);
router.get('/history', requireUser, community.historyIndex);
router.delete('/history', requireUser, community.historyClear);
router.get('/me/stats', requireUser, engagement.personalStats);
router.get('/recommendations', engagement.recommendations);

// ---------- Notifications & Reports & Listening Party ----------
router.get('/notifications', requireUser, engagement.notificationsIndex);
router.patch('/notifications/read-all', requireUser, engagement.notificationsReadAll);
router.patch('/notifications/:id/read', requireUser, engagement.notificationRead);
router.post('/reports', requireUser, engagement.reportCreate);
router.get('/party/rooms', engagement.partyRooms);

// ---------- Playlists ----------
router.get('/playlists', community.playlistIndex);
router.post('/playlists', requireUser, ...playlistCover, community.playlistCreate);
router.get('/playlists/:idOrSlug', community.playlistDetail);
router.patch('/playlists/:id', requireUser, ...playlistCover, community.playlistUpdate);
router.delete('/playlists/:id', requireUser, community.playlistDelete);
router.post('/playlists/:id/songs', requireUser, community.playlistAddSong);
router.delete('/playlists/:id/songs/:songId', requireUser, community.playlistRemoveSong);
router.patch('/playlists/:id/reorder', requireUser, community.playlistReorder);

// ---------- Search & Settings ----------
router.get('/search/suggest', music.suggest);
router.get('/search', music.search);
router.get('/settings/general', music.settingGeneral);

// ---------- Auth (client user) ----------
router.get('/auth/config', auth.authConfig);
router.post('/auth/google', authLimiter, auth.googleLogin);
router.post('/auth/google/link', requireUser, authLimiter, auth.linkGoogle);
router.get('/auth/sessions', requireUser, auth.sessionsIndex);
router.delete('/auth/sessions', requireUser, auth.sessionsRevokeOthers);
router.delete('/auth/sessions/:id', requireUser, auth.sessionRevoke);
router.post('/auth/register', authLimiter, auth.register);
router.post('/auth/login', authLimiter, auth.login);
router.post('/auth/logout', auth.logout);
router.post('/auth/verify-email', auth.verifyEmail);
router.post('/auth/resend-verification', requireUser, otpLimiter, auth.resendVerification);
router.post('/auth/password/forgot', otpLimiter, auth.forgotPassword);
router.post('/auth/password/otp', otpLimiter, auth.otpPassword);
router.post('/auth/password/reset', auth.resetPassword);
router.patch('/auth/password/change', requireUser, auth.changePassword);
router.get('/auth/me', auth.me);
router.patch('/auth/me', requireUser, ...userAvatar, auth.updateMe);

export const clientApiRouter: Router = router;
