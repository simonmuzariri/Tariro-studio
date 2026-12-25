// The bridge to the computer (or its stand-in on a phone) must exist before the app loads.
import './platform/install';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { SignInGate } from './online/SignInGate';
import { Splash } from './Splash';
import '@fontsource-variable/nunito';
import '@fontsource-variable/jetbrains-mono';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');
createRoot(root).render(
  <StrictMode>
    <SignInGate>
      <App />
    </SignInGate>
    <Splash />
  </StrictMode>,
);
