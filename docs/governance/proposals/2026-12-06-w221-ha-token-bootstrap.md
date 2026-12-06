# W-221: Home Assistant token bootstrap into the vault (design note, proposed)

Status: proposed. Docs only. Nothing here was run, built or tested, and no secret was touched.

## Question

Nate asked (6 Dec 2026): when we clone or create a new instance, should generating the Home Assistant token and putting it in the vault be automatic and passwordless?

## What exists today (read from the repo)

- Storage half: Ansible Vault `vault_ha_token` goes through the `secrets` role into the host `.env` as `HA_TOKEN`, re-templated on every run.
- Generation half: absent. `cabin-orchestration-platform/docs/DEPLOY.md` says a person creates the token in the Home Assistant UI (Profile, Security, Long-lived access tokens). `ansible/README.md` and `ansible/playbooks/rotate-secrets.yml` say `HA_TOKEN` rotation "isn't built yet".
- No Home Assistant role exists in `ansible/roles`.
- A blank `vault_ha_token` blanks live `HA_TOKEN` and disables discovery; `rotate-secrets.yml` guards against it.
- D23: the M920q runs the only Home Assistant. `vault_home_ha_token` stays blank by design (R-HD-3). This row does not change that.

## Proposed design (unverified Home Assistant behavior, to be checked first)

A `homeassistant_bootstrap` role, run by Nate or by the clone workflow on the host, never by an agent:

Generation, vault storage, runtime activation and revocation are separate steps. Each must pass before the next starts.

1. Generate an owner password on the host and store it in Ansible Vault (`vault_ha_owner_password`). It is never printed.
2. New instance only: complete first-boot onboarding through Home Assistant's onboarding API, which is open only until the first user exists.
3. Open an authenticated session as the owner and request a long-lived token over the websocket command `auth/long_lived_access_token`.
4. Store: write the token into `vault_ha_token` non-interactively, keeping the prior vault value recoverable, then run `site.yml --tags secrets`. That role only renders env files; it does not restart anything.
5. Activate: explicitly recreate or reload only the consumer. The backend reads `HA_TOKEN` through `@Value` at startup (`HomeAssistantAdapter`), so templating alone proves nothing about the running process. No whole-stack restart.
6. Verify: make a real authenticated Home Assistant request with the replacement token, and observe backend discovery recovering (redacted status and counts only). `HaTokenCabinHealthIndicator` only tests that the token is nonblank and returns UP for any nonblank string, so it is not this proof.
7. Revoke the old token only after step 6 passes. Until then it stays valid.
8. Failure at 4 to 6: restore the prior vault and runtime configuration and keep the old token. The new token is revoked, not left live.
9. Rotation: the same role logs in with the stored owner password and repeats 3 to 8. Extend `rotate-secrets.yml` rather than adding a second path.

An already-onboarded instance skips step 2 and logs in with the vault owner password; if that password is unknown, recovery is a Nate host step.

## Honest limits

- This is not strictly passwordless: the owner password exists, and lives only in the vault.
- Steps 2, 3 and the revoke in 6 rest on Home Assistant behavior that has not been tested here. AC2 requires a throwaway instance check first, including a rejected token and a failed verification with rollback.
- The first vault entry and the first run are Nate's: credentials, host write.
- ESPHome node keys are a separate lifecycle (W-220) and are not stored in Ansible Vault today.

## Decisions for Cowork and Nate

1. Approve the design direction, or choose to keep the token manual and only document it.
2. Where the owner password lives (vault, as proposed, or the password manager).
3. Whether the clone workflow runs the role automatically or Nate triggers it.
