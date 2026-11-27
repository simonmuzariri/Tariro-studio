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
    // Learners' phones often run older Android: keep the web view's own back/zoom behaviour simple.
    allowMixedContent: false,
    captureInput: true,
  },
};

export default config;
