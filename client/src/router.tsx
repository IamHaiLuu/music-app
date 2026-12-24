import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, Outlet } from 'react-router-dom';
import { ClientLayout } from './layouts/ClientLayout';
import { Loading } from './components/common/AsyncView';
import { NotFoundPage } from './components/common/NotFoundPage';
import { RouteErrorPage } from './components/common/ErrorBoundary';
import { HomePage, SearchResultPage, SongsByTopicPage, TopicsPage } from './pages/client/BrowsePages';

/** Lazy-load named export → chunk admin tách riêng khỏi bundle client. */
const lazyNamed = <M extends Record<string, unknown>>(loader: () => Promise<M>, name: keyof M) =>
    lazy(async () => ({ default: (await loader())[name] as ComponentType }));

// ===== Client pages (lazy, trừ BrowsePages chứa HomePage) =====
const songPages = () => import('./pages/client/SongPages');
const discoverPages = () => import('./pages/client/DiscoverPages');
const libraryPages = () => import('./pages/client/LibraryPages');
const statsPage = () => import('./pages/client/StatsPage');
const partyPage = () => import('./pages/client/PartyPage');
const authPages = () => import('./pages/client/AuthPages');

const FavoriteSongsPage = lazyNamed(songPages, 'FavoriteSongsPage');
const SongDetailPage = lazyNamed(songPages, 'SongDetailPage');
const UserInfoPage = lazyNamed(songPages, 'UserInfoPage');
const AlbumDetailPage = lazyNamed(discoverPages, 'AlbumDetailPage');
const AlbumsPage = lazyNamed(discoverPages, 'AlbumsPage');
const ChartsPage = lazyNamed(discoverPages, 'ChartsPage');
const SingerDetailPage = lazyNamed(discoverPages, 'SingerDetailPage');
const SingersPage = lazyNamed(discoverPages, 'SingersPage');
const HistoryPage = lazyNamed(libraryPages, 'HistoryPage');
const PlaylistDetailPage = lazyNamed(libraryPages, 'PlaylistDetailPage');
const PlaylistsPage = lazyNamed(libraryPages, 'PlaylistsPage');
const StatsPage = lazyNamed(statsPage, 'StatsPage');
const PartyPage = lazyNamed(partyPage, 'PartyPage');
const ForgotPasswordPage = lazyNamed(authPages, 'ForgotPasswordPage');
const LoginPage = lazyNamed(authPages, 'LoginPage');
const OtpPasswordPage = lazyNamed(authPages, 'OtpPasswordPage');
const RegisterPage = lazyNamed(authPages, 'RegisterPage');
const ResetPasswordPage = lazyNamed(authPages, 'ResetPasswordPage');
const VerifyEmailPage = lazyNamed(authPages, 'VerifyEmailPage');

const adminLayout = () => import('./layouts/AdminLayout');
const adminMisc = () => import('./pages/admin/AdminMiscPages');
const catalog = () => import('./pages/admin/catalog/TopicSingerPages');
const songs = () => import('./pages/admin/catalog/SongPages');
const people = () => import('./pages/admin/people/PeoplePages');
const roles = () => import('./pages/admin/roles/RolePages');
const operations = () => import('./pages/admin/operations/OperationsPages');
const reports = () => import('./pages/admin/operations/ReportPages');
const adminAuthCtx = () => import('./pages/admin/AdminRoot');

const AdminRoot = lazyNamed(adminAuthCtx, 'AdminRoot');
const AdminProtectedLayout = lazyNamed(adminAuthCtx, 'AdminProtectedLayout');
const AdminAuthLayout = lazyNamed(adminLayout, 'AdminAuthLayout');
const AdminLoginPage = lazyNamed(adminMisc, 'AdminLoginPage');
const AdminForgotPasswordPage = lazyNamed(adminMisc, 'AdminForgotPasswordPage');
const AdminOtpPasswordPage = lazyNamed(adminMisc, 'AdminOtpPasswordPage');
const AdminResetPasswordPage = lazyNamed(adminMisc, 'AdminResetPasswordPage');
const DashboardPage = lazyNamed(adminMisc, 'DashboardPage');
const SettingGeneralPage = lazyNamed(adminMisc, 'SettingGeneralPage');
const TopicListPage = lazyNamed(catalog, 'TopicListPage');
const TopicFormPage = lazyNamed(catalog, 'TopicFormPage');
const TopicDetailPage = lazyNamed(catalog, 'TopicDetailPage');
const SingerListPage = lazyNamed(catalog, 'SingerListPage');
const SingerFormPage = lazyNamed(catalog, 'SingerFormPage');
const SingerDetailPageAdmin = lazyNamed(catalog, 'SingerDetailPage');
const SongListPage = lazyNamed(songs, 'SongListPage');
const SongFormPage = lazyNamed(songs, 'SongFormPage');
const SongDetailAdminPage = lazyNamed(songs, 'SongDetailAdminPage');
const AlbumListPage = lazyNamed(operations, 'AlbumListPage');
const AlbumFormPage = lazyNamed(operations, 'AlbumFormPage');
const AlbumDetailAdminPage = lazyNamed(operations, 'AlbumDetailAdminPage');
const CommentListPage = lazyNamed(operations, 'CommentListPage');
const ReportListPage = lazyNamed(reports, 'ReportListPage');
const TrashPage = lazyNamed(operations, 'TrashPage');
const AuditLogPage = lazyNamed(operations, 'AuditLogPage');
const AccountListPage = lazyNamed(people, 'AccountListPage');
const AccountFormPage = lazyNamed(people, 'AccountFormPage');
const AccountDetailPage = lazyNamed(people, 'AccountDetailPage');
const UserListPage = lazyNamed(people, 'UserListPage');
const UserFormPage = lazyNamed(people, 'UserFormPage');
const UserDetailPage = lazyNamed(people, 'UserDetailPage');
const MyAccountPage = lazyNamed(people, 'MyAccountPage');
const RoleListPage = lazyNamed(roles, 'RoleListPage');
const RoleFormPage = lazyNamed(roles, 'RoleFormPage');
const RoleDetailPage = lazyNamed(roles, 'RoleDetailPage');
const PermissionsPage = lazyNamed(roles, 'PermissionsPage');

const S = ({ children }: { children: ReactNode }) => <Suspense fallback={<Loading />}>{children}</Suspense>;

const crud = (path: string, List: ComponentType, Form: ComponentType, Detail: ComponentType) => ({
    path,
    children: [
        { index: true, element: <List /> },
        { path: 'create', element: <Form /> },
        { path: 'edit/:id', element: <Form /> },
        { path: 'detail/:id', element: <Detail /> },
    ],
});

export const router = createBrowserRouter([
    // ===================== Client =====================
    {
        path: '/',
        element: <ClientLayout />,
        errorElement: <RouteErrorPage />,
        children: [
            { index: true, element: <HomePage /> },
            {
                element: (
                    <S>
                        <Outlet />
                    </S>
                ),
                children: [
                    { path: 'charts', element: <ChartsPage /> },
                    { path: 'topics', element: <TopicsPage /> },
                    { path: 'singers', element: <SingersPage /> },
                    { path: 'singers/:slugOrId', element: <SingerDetailPage /> },
                    { path: 'albums', element: <AlbumsPage /> },
                    { path: 'albums/:slugOrId', element: <AlbumDetailPage /> },
                    { path: 'playlists', element: <PlaylistsPage /> },
                    { path: 'playlists/:idOrSlug', element: <PlaylistDetailPage /> },
                    { path: 'history', element: <HistoryPage /> },
                    { path: 'stats', element: <StatsPage /> },
                    { path: 'party', element: <PartyPage /> },
                    { path: 'party/:code', element: <PartyPage /> },
                    { path: 'songs/detail/:slugSong', element: <SongDetailPage /> },
                    { path: 'songs/:slugTopic', element: <SongsByTopicPage /> },
                    { path: 'search/result', element: <SearchResultPage /> },
                    { path: 'favorite-songs', element: <FavoriteSongsPage /> },
                    { path: 'users/login', element: <LoginPage /> },
                    { path: 'users/register', element: <RegisterPage /> },
                    { path: 'users/verify-email', element: <VerifyEmailPage /> },
                    { path: 'users/password/forgot', element: <ForgotPasswordPage /> },
                    { path: 'users/password/otp', element: <OtpPasswordPage /> },
                    { path: 'users/password/reset', element: <ResetPasswordPage /> },
                    { path: 'users/info', element: <UserInfoPage /> },
                    { path: '*', element: <NotFoundPage /> },
                ],
            },
        ],
    },

    // ===================== Admin (/admin/...) =====================
    {
        path: '/admin',
        errorElement: <RouteErrorPage />,
        element: (
            <S>
                <AdminRoot />
            </S>
        ),
        children: [
            { index: true, element: <Navigate to="/admin/dashboard" replace /> },
            {
                path: 'auth',
                element: <AdminAuthLayout />,
                children: [
                    { path: 'login', element: <AdminLoginPage /> },
                    { path: 'forgot-password', element: <AdminForgotPasswordPage /> },
                    { path: 'otp-password', element: <AdminOtpPasswordPage /> },
                    { path: 'reset-password', element: <AdminResetPasswordPage /> },
                ],
            },
            {
                element: <AdminProtectedLayout />,
                children: [
                    {
                        element: (
                            <S>
                                <Outlet />
                            </S>
                        ),
                        children: [
                            { path: 'dashboard', element: <DashboardPage /> },
                            { path: 'my-account', element: <MyAccountPage /> },
                            crud('topics', TopicListPage, TopicFormPage, TopicDetailPage),
                            crud('singers', SingerListPage, SingerFormPage, SingerDetailPageAdmin),
                            crud('albums', AlbumListPage, AlbumFormPage, AlbumDetailAdminPage),
                            crud('songs', SongListPage, SongFormPage, SongDetailAdminPage),
                            crud('accounts', AccountListPage, AccountFormPage, AccountDetailPage),
                            crud('users', UserListPage, UserFormPage, UserDetailPage),
                            { path: 'comments', element: <CommentListPage /> },
                            { path: 'reports', element: <ReportListPage /> },
                            { path: 'trash', element: <TrashPage /> },
                            { path: 'audit-logs', element: <AuditLogPage /> },
                            {
                                path: 'roles',
                                children: [
                                    { index: true, element: <RoleListPage /> },
                                    { path: 'create', element: <RoleFormPage /> },
                                    { path: 'edit/:id', element: <RoleFormPage /> },
                                    { path: 'detail/:id', element: <RoleDetailPage /> },
                                    { path: 'permissions', element: <PermissionsPage /> },
                                ],
                            },
                            { path: 'settings/general', element: <SettingGeneralPage /> },
                            { path: '*', element: <NotFoundPage homePath="/admin/dashboard" /> },
                        ],
                    },
                ],
            },
        ],
    },
]);
