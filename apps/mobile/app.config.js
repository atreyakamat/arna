// Wraps app.json. google-services.json is a private file kept in EAS as the GOOGLE_SERVICES_JSON
// file variable (never committed); Android push needs it. The EAS project ID is public: it lives in
// app.json (expo.extra.eas.projectId) once the project exists on expo.dev, or comes from EAS_PROJECT_ID.
module.exports = ({ config }) => {
  const projectId = config.extra?.eas?.projectId ?? process.env.EAS_PROJECT_ID;
  return {
    ...config,
    owner: 'arnaluxuryliving',
    extra: { ...config.extra, ...(projectId ? { eas: { ...config.extra?.eas, projectId } } : {}) },
    android: {
      ...config.android,
      ...(process.env.GOOGLE_SERVICES_JSON ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON } : {}),
    },
  };
};
