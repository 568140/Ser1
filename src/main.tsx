import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {registerOfflineShellSW} from './services/offlineWorker';

createRoot(document.getElementById('root')!).render(<App />);
registerOfflineShellSW();
