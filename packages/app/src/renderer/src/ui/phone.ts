import { useSyncExternalStore } from 'react';

/**
 * A phone, as the layout sees it (styles.css uses the same query): narrower than 900 px (a phone, or a tablet held upright), or a touch
 * screen held sideways (under 500 px tall). A desktop window is never one, however small, unless it is narrow.
 */
export const PHONE_QUERY = '(max-width: 900px), (max-height: 500px) and (pointer: coarse)';

export const isPhoneLayout = (): boolean => typeof window !== 'undefined' && window.matchMedia?.(PHONE_QUERY).matches === true;


const subscribe = (change: () => void): (() => void) => {
  const q = typeof window !== 'undefined' ? window.matchMedia?.(PHONE_QUERY) : undefined;
  q?.addEventListener('change', change);
  return () => q?.removeEventListener('change', change);
};

/** Whether the phone layout is showing, following the window as it is resized or the phone turned. */
export function usePhoneLayout(): boolean {
  return useSyncExternalStore(subscribe, isPhoneLayout, () => false);
}

/**
 * The app without Electron (the Android app, or a browser): no Arduino toolchain and no USB ports of
 * the computer's own. Programs go to a board from here over a USB-OTG cable or Bluetooth (SendToBoard).
 */
export const onMobilePlatform = (): boolean => typeof document !== 'undefined' && document.documentElement.dataset['platform'] === 'mobile';
