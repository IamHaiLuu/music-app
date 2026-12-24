import { RouterProvider } from 'react-router-dom';
import { router } from './router';
import { ThemeProvider } from './contexts/ThemeContext';
import { ToastProvider } from './contexts/ToastContext';
import { SettingProvider } from './contexts/SettingContext';
import { AuthProvider } from './contexts/AuthContext';
import { AppErrorBoundary } from './components/common/ErrorBoundary';

export default function App() {
    return (
        <AppErrorBoundary>
            <ThemeProvider>
                <ToastProvider>
                    <SettingProvider>
                        <AuthProvider>
                            <RouterProvider router={router} />
                        </AuthProvider>
                    </SettingProvider>
                </ToastProvider>
            </ThemeProvider>
        </AppErrorBoundary>
    );
}
