// Marks the page with the attention-profile bytes this bundle was built from (see vite.config.js). Nothing reads it
// in the app; the release verifier reads the served script, and the attribute keeps the string in the bundle.
document.documentElement.dataset.profileIdentity = __PROFILE_IDENTITY__;
