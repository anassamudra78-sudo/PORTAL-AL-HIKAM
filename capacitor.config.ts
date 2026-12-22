import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'id.ponpesalhikam.portal',
  appName: 'Portal Al-Hikam',
  webDir: 'dist',
  server: {
    url: 'https://portal-al-hikam.vercel.app',
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
  },
  plugins: {
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
  },
};

export default config;
