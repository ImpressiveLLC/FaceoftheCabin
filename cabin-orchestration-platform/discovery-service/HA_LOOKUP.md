# W-222 / Home Assistant product evidence

Use the [Works with Home Assistant certified product list](https://works-with.home-assistant.io/certified-products/)
as one source during device lookup and registration. The list covers a subset of products.
A missing listing says nothing about whether a device works. A listing cannot prove installation,
firmware compatibility, sensor meaning, thresholds or permission to control anything.

The browser asks the site backend via POST /api/devices/discovery/ha-lookup. An existing
device can use its local deviceId. Manual checks take vendor and model. The backend sends
only vendor and model to the local discovery service via POST /ha-lookup. The separate
assisted discovery route retains its own vendor and web behavior. Opening a product source
link takes the user to the pinned public GitHub file.

A single brand and model number match is exact. Product names, shared numbers, multi-model
listings and model-only queries yield possible matches (up to five). Punctuation in model
numbers matters. Missing model, no match and unavailable catalog are distinct results.
No lookup writes a registry record or applies an ontology mapping.

## Refresh and verify

The production image builds its local index from the reviewed commit and SHA-256 digests
in app/ha_products.lock.json. Index construction needs access to raw.githubusercontent.com.
A missing file, checksum mismatch or invalid source stops the build. Runtime searches work
offline. To propose an update, run these commands from discovery-service with dependencies
installed, substituting a reviewed upstream commit for REVISION.

    git clone --no-checkout https://github.com/home-assistant/works-with.home-assistant.io.git ../wwha-reference
    python refresh_ha_products.py ../wwha-reference REVISION
    python -m app.ha_products
    python -m pytest -q

For later updates fetch the existing reference clone. Review changed manufacturers, dropped
listings and model collisions before submitting the lock in a PR. Keep generated data out of
Git. Revert the lock and rebuild to restore an earlier catalog. Offline CI uses synthetic data.
For the initial pin d954a29a, verify Third Reality 3RSP02028BZ (exact), 3RVS01031Z
(two candidates), and an invented model (no match). Check that registration can proceed
when discovery is unavailable and that changing the selected device clears previous results.

## Separate reconciliation decision

Only after lookup verification, propose a read-only local comparison by stable device ID,
registry snapshot time and catalog revision. Count exact, conflicting, ambiguous, incomplete
and unmatched identities separately. Keep outages out of coverage denominators and report
them explicitly. Quarantine disagreements. Review candidate mappings before deciding what
belongs in the ontology, registry or service logic. No inventory export or automatic writes.
