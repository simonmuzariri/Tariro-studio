/**
 * Runs first: without Electron's preload (on Android, or in a browser) the page gets the web bridge,
 * and <html data-platform="mobile"> so the layout and the title bar adapt. On the desktop nothing changes.
 */
import { webBridge } from './webBridge';

if (!('studio' in window)) {
  Object.defineProperty(window, 'studio', { value: webBridge, writable: false });
  document.documentElement.dataset['platform'] = 'mobile';
}
