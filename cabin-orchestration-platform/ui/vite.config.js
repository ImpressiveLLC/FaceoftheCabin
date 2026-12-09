import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

// Release identity (R1b): the hash of the attention-profile bytes this bundle was built from.
// scripts/ontology/verify_release.py looks for the marker in the served entry script.
const profileBytes = readFileSync(new URL('./src/attentionProfiles.json', import.meta.url))
const profileIdentity = `profile-bytes-sha256:${createHash('sha256').update(profileBytes).digest('hex')}`

export default defineConfig({
  plugins: [react()],
  define: { __PROFILE_IDENTITY__: JSON.stringify(profileIdentity) },
  test: {
    environment: 'jsdom',
    globals: true,
    exclude: ['e2e/**', '**/node_modules/**'],
  },
})
