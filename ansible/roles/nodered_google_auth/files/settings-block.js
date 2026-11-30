// Node-RED runs the cabin's automations, so a broken sign-in must never stop it from starting.
try {
  module.exports.adminAuth = require("./google-auth.js");
} catch (error) {
  // The adminAuth set above stays. With none set, nobody can sign in rather than everybody.
  if (!module.exports.adminAuth) module.exports.adminAuth = { type: "credentials", users: [] };
  console.error("Google sign-in is unavailable, keeping the earlier sign-in: " + error.message);
}
