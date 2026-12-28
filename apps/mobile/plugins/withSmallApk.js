// A smaller file for the APKs we send to phones by hand (staff and preview builds).
// - Only the two ARM processor types: every Android phone uses one of them. The other two (x86) are for emulators on a
//   PC, so the development build keeps them. The Play Store bundle is left alone: Google splits it per phone itself.
// - Native libraries are compressed inside the APK. The phone unpacks them once, when it installs the app.
// Nothing in the app's own code changes, so an APK built this way still takes the same in-app updates (same version).
const { withGradleProperties } = require('expo/config-plugins');

const SMALL = {
  reactNativeArchitectures: 'armeabi-v7a,arm64-v8a',
  'expo.useLegacyPackaging': 'true',
};
const PROFILES = ['staff', 'preview'];

module.exports = (config) => {
  if (!PROFILES.includes(process.env.EAS_BUILD_PROFILE)) return config;
  return withGradleProperties(config, (c) => {
    c.modResults = [
      ...c.modResults.filter((p) => p.type !== 'property' || !(p.key in SMALL)),
      ...Object.entries(SMALL).map(([key, value]) => ({ type: 'property', key, value })),
    ];
    return c;
  });
};
