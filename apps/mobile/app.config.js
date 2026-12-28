// Wraps app.json. google-services.json is a private file kept in EAS as the GOOGLE_SERVICES_JSON
// file variable (never committed); Android push needs it. The EAS project ID is public: it lives in
// app.json (expo.extra.eas.projectId) once the project exists on expo.dev, or comes from EAS_PROJECT_ID.
module.exports = ({ config }) => {
  // A build for staff with no database address would quietly run on made-up demo data: stop it instead.
  if (['production', 'staff'].includes(process.env.EAS_BUILD_PROFILE) && !(process.env.EXPO_PUBLIC_SUPABASE_URL && process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY)) {
    throw new Error('EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY are missing for this build.');
  }
  const projectId = config.extra?.eas?.projectId ?? process.env.EAS_PROJECT_ID;
  return {
    ...config,
    owner: 'arnaluxuryliving',
    plugins: [...(config.plugins ?? []), './plugins/withSmallApk'],
    extra: { ...config.extra, ...(projectId ? { eas: { ...config.extra?.eas, projectId } } : {}) },
    android: {
      ...config.android,
      ...(process.env.GOOGLE_SERVICES_JSON ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON } : {}),
    },
  };
};
