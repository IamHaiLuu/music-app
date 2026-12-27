declare global {
    interface Window {
        google?: {
            accounts?: {
                id?: {
                    initialize: (opts: {
                        client_id: string;
                        callback: (resp: { credential?: string }) => void;
                    }) => void;
                    renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
                };
            };
        };
    }
}

const GSI_SRC = 'https://accounts.google.com/gsi/client';
let gsiLoadPromise: Promise<void> | null = null;
let gsiInitializedFor: string | null = null;
let gsiCredentialHandler: ((credential: string) => void) | null = null;

export const loadGoogleGsi = (): Promise<void> => {
    if (window.google?.accounts?.id) return Promise.resolve();
    if (gsiLoadPromise) return gsiLoadPromise;
    gsiLoadPromise = new Promise<void>((resolve, reject) => {
        const existing = document.querySelector<HTMLScriptElement>(`script[src="${GSI_SRC}"]`);
        const script = existing || document.createElement('script');
        const onLoad = () => resolve();
        const onError = () => {
            gsiLoadPromise = null;
            script.remove();
            reject(new Error('Không tải được Google Sign-In'));
        };
        script.addEventListener('load', onLoad, { once: true });
        script.addEventListener('error', onError, { once: true });
        if (!existing) {
            script.src = GSI_SRC;
            script.async = true;
            script.defer = true;
            document.head.appendChild(script);
        } else if (window.google?.accounts?.id) {
            resolve();
        }
    });
    return gsiLoadPromise;
};

export const setGoogleCredentialHandler = (handler: ((credential: string) => void) | null): void => {
    gsiCredentialHandler = handler;
};

export const ensureGoogleGsiInitialized = (clientId: string) => {
    const gsi = window.google?.accounts?.id;
    if (!gsi) return null;
    if (gsiInitializedFor !== clientId) {
        gsi.initialize({
            client_id: clientId,
            callback: (resp) => {
                if (resp.credential) gsiCredentialHandler?.(resp.credential);
            },
        });
        gsiInitializedFor = clientId;
    }
    return gsi;
};
