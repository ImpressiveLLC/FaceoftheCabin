import React from "react";
import MetaChips from "./MetaChips.jsx";

// What each way in is for, in one line. Anything configured that isn't listed
// (WireGuard, ZeroTier ...) still shows as a chip, just without a note. The SSH
// test runs first so "SSH via Tailscale" gets the SSH note, not Tailscale's.
const REMOTE_ACCESS_NOTES = [
  { test: /ssh/i, note: "Shell access over the private network: ssh <user>@<tailscale-name>. No SSH port is opened to the internet." },
  { test: /tailscale/i, note: "Private network for the app, SSH and admin tools. Nothing is exposed to the internet." },
  { test: /cloudflare/i, note: "Public HTTPS address for chosen pages (sign-in, share links) through an outbound tunnel. No open ports." },
];

// The ways into this instance, and what a new clone needs before it can be
// reached the same way. The same steps live in docs/REPLICATION.md (section 4).
export function RemoteAccessCard({ methods }) {
  return (
    <>
      <MetaChips items={methods} />
      <ul className="remote-access-notes">
        {methods.map(m => {
          const found = REMOTE_ACCESS_NOTES.find(n => n.test.test(m));
          return found ? <li key={m}><strong>{m}</strong> — {found.note}</li> : null;
        })}
      </ul>
      <details className="remote-access-clone">
        <summary>Connect a new clone</summary>
        <h4 className="platform-section-title">Before you start</h4>
        <ul className="remote-access-steps">
          <li>An always-on Linux host with Docker, running the app (docs/REPLICATION.md).</li>
          <li>A Tailscale account (the free tier is enough) with MagicDNS on, and your phone or laptop signed in to the same tailnet.</li>
          <li>The clone's LAN subnet (<code>ip route</code>), different from every other site's: two sites can't both advertise 192.168.1.0/24. Only needed to reach other LAN devices such as cameras; the hub itself is reachable by name without it.</li>
          <li>Optional, for a public address: a domain on Cloudflare and a tunnel token.</li>
        </ul>
        <h4 className="platform-section-title">Run on the clone's host</h4>
        <code className="code-block code-block-scroll">{`curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up --ssh --accept-routes \\
  --hostname=<site>-hub \\
  --advertise-routes=<subnet>/24`}</code>
        <h4 className="platform-section-title">Change before running</h4>
        <ul className="remote-access-steps">
          <li><code>{"<site>-hub"}</code>: the clone's own name, for example <code>home-hub</code>. The app reaches a site at that name (<code>VITE_&lt;SITE&gt;_API_BASE</code>, for example <code>http://home-hub:8080</code>).</li>
          <li><code>{"<subnet>/24"}</code>: the clone's LAN, for example <code>192.168.4.0/24</code>. Delete that line if you don't need LAN devices.</li>
          <li><code>--ssh</code> turns on <code>{"ssh <user>@<site>-hub"}</code>. Remove it to keep SSH off Tailscale.</li>
        </ul>
        <h4 className="platform-section-title">Then</h4>
        <ol className="remote-access-steps">
          <li>Open the sign-in link the command prints.</li>
          <li>In the Tailscale admin console, approve the advertised route (Machines → the host → Edit route settings).</li>
          <li>Run <code>tailscale status</code>, then open the clone's app by its name from a device on the tailnet.</li>
          <li>Set <code>CABIN_INSTANCE_REMOTE_ACCESS=Tailscale</code> (add <code>,Cloudflare Tunnel</code> if you use one) in the clone's <code>.env</code> and redeploy, so this card lists it.</li>
        </ol>
      </details>
    </>
  );
}
