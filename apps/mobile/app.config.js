// Wraps app.json. google-services.json is a private file kept in EAS as the GOOGLE_SERVICES_JSON
// file variable (never committed). Locally it is simply absent, which is fine until push is wired up.
module.exports = ({ config }) => ({
  ...config,
  owner: 'arnaluxuryliving',
  runtimeVersion: { policy: 'appVersion' },
  updates: { url: 'https://u.expo.dev/dd0084c2-b72c-4bee-880f-0c9c0375bd51' },
  extra: { ...config.extra, eas: { projectId: 'dd0084c2-b72c-4bee-880f-0c9c0375bd51' } },
  android: {
    ...config.android,
    ...(process.env.GOOGLE_SERVICES_JSON ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON } : {}),
  },
});
