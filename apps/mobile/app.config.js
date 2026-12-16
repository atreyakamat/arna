// Wraps app.json. google-services.json is a private file kept in EAS as the GOOGLE_SERVICES_JSON
// file variable (never committed). Locally it is simply absent, which is fine until push is wired up.
module.exports = ({ config }) => ({
  ...config,
  owner: 'arnaluxuryliving',
  android: {
    ...config.android,
    ...(process.env.GOOGLE_SERVICES_JSON ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON } : {}),
  },
});
