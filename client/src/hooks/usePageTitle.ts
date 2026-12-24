import { useEffect } from 'react';
import { useSetting } from '../contexts/SettingContext';

/** Tương đương `title #{title}` trong layout Pug. */
export function usePageTitle(title?: string | null) {
    const { setting } = useSetting();
    useEffect(() => {
        const site = setting?.webSiteName;
        document.title = title ? (site ? `${title} | ${site}` : title) : site || 'Music App';
    }, [title, setting?.webSiteName]);
}
