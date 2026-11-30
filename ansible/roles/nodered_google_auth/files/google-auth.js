// Node-RED adminAuth: sign in with Google, for a fixed list of accounts. Installed beside settings.js by
// ansible/roles/nodered_google_auth. Its settings, including the client secret, are in google-auth.json.
const config = require("./google-auth.json");

const admins = String(config.adminEmails || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
if (!config.clientID || !config.clientSecret || !config.callbackURL || admins.length === 0) {
  // Node-RED must not start with a sign-in that admits nobody, or anybody.
  throw new Error("google-auth.json needs clientID, clientSecret, callbackURL and adminEmails");
}

// The listed address of a Google profile, only when Google says it is verified; otherwise null.
function allowedEmail(profile) {
  const match = ((profile && profile.emails) || []).find((e) =>
    (e.verified === true || e.verified === "true") && admins.includes(String(e.value).toLowerCase()));
  return match ? String(match.value).toLowerCase() : null;
}

module.exports = {
  type: "strategy",
  strategy: {
    name: "google",
    label: "Sign in with Google",
    icon: "fa-google",
    strategy: require("passport-google-oauth20").Strategy,
    options: {
      clientID: config.clientID,
      clientSecret: config.clientSecret,
      callbackURL: config.callbackURL,
      scope: ["email", "profile"],
      verify: (accessToken, refreshToken, profile, done) => {
        const email = allowedEmail(profile);
        done(null, email ? { username: email } : false);
      },
    },
  },
  users: admins.map((username) => ({ username, permissions: "*" })),
};
