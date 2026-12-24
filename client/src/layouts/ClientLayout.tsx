import { useEffect, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { PlayerProvider, usePlayer } from '../contexts/PlayerContext';
import { ClientSidebar, ClientTopbar, Footer, MobileBottomNav } from '../components/client/Header';
import { CommandPalette } from '../components/client/CommandPalette';
import { GlobalPlayerBar } from '../components/player/GlobalPlayerBar';
import { NowPlayingOverlay } from '../components/player/NowPlayingOverlay';
import { ToastViewport } from '../components/common/ToastViewport';

function ClientShell() {
    const { current } = usePlayer();
    const [cmdOpen, setCmdOpen] = useState(false);

    // Phím tắt toàn cục Ctrl+K / ⌘K để mở Command Palette
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                setCmdOpen((o) => !o);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, []);

    return (
        <div className={`client-app client-shell${current ? ' has-player' : ''}`}>
            <ToastViewport />
            <ClientSidebar />
            <div className="cs-workspace">
                <ClientTopbar onOpenCommand={() => setCmdOpen(true)} />
                <main className="cs-content">
                    <Outlet />
                </main>
                <Footer />
            </div>
            <MobileBottomNav />
            <GlobalPlayerBar />
            <NowPlayingOverlay />
            <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />
        </div>
    );
}

/** Client Layout Pro: PlayerProvider giữ audio liên tục khi chuyển trang + Sidebar + Topbar + Fullscreen Karaoke + Ctrl+K. */
export function ClientLayout() {
    return (
        <PlayerProvider>
            <ClientShell />
        </PlayerProvider>
    );
}
