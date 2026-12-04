// Capacitor configuration for building native Android & iOS apps from SPACE HR web build.
// Install @capacitor/cli @capacitor/core @capacitor/android @capacitor/ios when ready to package native apps.
const config = {
  appId: 'com.spacehr.app',
  appName: 'SPACE HR',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1500,
      backgroundColor: '#141416',
      showSpinner: false,
    },
  },
};

export default config;
