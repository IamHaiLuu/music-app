import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

// Self-hosted Vietnamese-first typography (100% CSP compliant, zero external requests)
import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
import '@fontsource/be-vietnam-pro/800.css';

// Bootstrap grid/utilities + FontAwesome icons
import 'bootstrap/dist/css/bootstrap.min.css';
import '@fortawesome/fontawesome-free/css/all.min.css';

// Enterprise Design System + Client Streaming Pro (admin-pro.css được lazy-load trong AdminRoot)
import './styles/tokens.css';
import './styles/client-pro.css';
import './styles/shared-widgets.css';

import App from './App';

createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <App />
    </StrictMode>
);
