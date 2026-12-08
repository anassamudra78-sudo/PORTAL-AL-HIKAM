import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'id.ponpesalhikam.portal',
  appName: 'Portal Al-Hikam',
  webDir: 'dist',
  server: {
    url: 'https://portal-al-hikam.vercel.app',
    cleartext: false,
  },
};

export default config;
