# QA runner for cabin-ui's Vitest unit suite — self-contained, no host
# dependencies beyond Docker. Mirrors family-hub/test/Dockerfile's pattern
# (see that file's comment); simpler here since Vitest runs in jsdom, no
# real browser image needed the way family-hub's Playwright suite needs one.
#
# Build context is the REPO ROOT, not this ui/ directory (unlike
# family-hub/test/Dockerfile) -- src/ThemeProvider.test.jsx includes a
# cross-repo drift check comparing this app's theme catalog against
# family-hub.html's, so that file needs to be reachable inside the image
# too. See that test's own comment for why (found 2026-08-07: family-hub
# had 2 presets this app didn't, a real gap with no guard against it
# recurring).
#
# Build: docker build -f cabin-orchestration-platform/ui/test/Dockerfile -t cabin-ui-qa .   (run from repo root)
# Run:   docker run --rm cabin-ui-qa
FROM node:20-alpine

WORKDIR /app
COPY cabin-orchestration-platform/ui/package.json cabin-orchestration-platform/ui/package-lock.json ./
RUN npm ci
COPY cabin-orchestration-platform/ui/. .
# Fixtures shared with the backend suite (status-check identity cases, sensor history). The whole
# directory: a test that imports a file this image lacks fails the deploy, not the PR check.
COPY cabin-orchestration-platform/contracts /contracts
COPY family-hub/family-hub.html /family-hub/family-hub.html
# UnicornPongEntry.test.jsx verifies the shared assets stay byte-identical.
COPY family-hub/unicorn-pong.js family-hub/unicorn-pong.css /family-hub/
COPY family-hub/brand/window-mark.svg /family-hub/brand/window-mark.svg
# scrollbarWidth.test.js checks the scrollbar rules of both apps.
COPY family-hub/touch-display.css /family-hub/touch-display.css
# CleanTheme.test.jsx reads every stylesheet the Hub page links and fails on a missing one.
COPY family-hub/hub-activities.css family-hub/kiosk.css family-hub/unicorn-pong-entry.css /family-hub/
# ThemeSignal.test.jsx checks the bundled fonts in both apps (Signal theme, 2026-10-29).
COPY family-hub/fonts /family-hub/fonts
COPY docs/ontology.yaml /docs/ontology.yaml
COPY docs/governance/verification/measurement-attention/oracle-cases.json /docs/governance/verification/measurement-attention/oracle-cases.json

CMD ["npm", "test"]
