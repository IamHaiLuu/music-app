import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { SettingGeneralDTO } from '@shared/types/api';
import { musicService } from '../services/music.service';

interface SettingContextValue {
    setting: SettingGeneralDTO | null;
    reload: () => void;
}

const SettingContext = createContext<SettingContextValue>({ setting: null, reload: () => undefined });

/** Thay cho middleware infoSetting (res.locals.setting) – logo, tên site, copyright. */
export function SettingProvider({ children }: { children: ReactNode }) {
    const [setting, setSetting] = useState<SettingGeneralDTO | null>(null);

    const reload = useCallback(() => {
        musicService
            .settingGeneral()
            .then((r) => setSetting(r.data))
            .catch(() => setSetting(null));
    }, []);

    useEffect(reload, [reload]);

    const value = useMemo(() => ({ setting, reload }), [setting, reload]);
    return <SettingContext.Provider value={value}>{children}</SettingContext.Provider>;
}

export const useSetting = () => useContext(SettingContext);
