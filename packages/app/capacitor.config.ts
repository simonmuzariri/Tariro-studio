import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Tariro Studio for Android: the interface (built by `npm run build:web` into out/web) in a web view.
 * Everything is in the APK, so it works offline in class.
 */
const config: CapacitorConfig = {
  appId: 'com.omorfotechlabs.tariro.studio',
  appName: 'Tariro Studio',
  webDir: 'out/web',
  android: {
    // The phone-camera link sends pictures to Tariro Studio on a computer on the same Wi-Fi or
    // hotspot, at a plain http:// address on the local network (a computer there has no certificate).
    allowMixedContent: true,
    captureInput: true,
  },
};

export default config;
