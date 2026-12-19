# Offline production stack decision tests

Run `python verify.py` in this directory with Python 3.12+ and a recent Git supporting `--no-lazy-fetch`. The tests use a temporary local Git repository and synthetic dictionaries. The B3 integration tests also need Docker CLI with Compose for local configuration rendering. No engine operations, credentials, or running services are needed. The strict runner fails on skips, expected failures or empty discovery. For diagnostics on an older Git or without Docker CLI, use `python -m unittest discover -v` and report any skips.

These offline contracts cover #970 push routing, manual dispatch and recovery. It changes no release behavior. No module issues commands to the stack.

* `route.changed_paths` compares the event before and after commits. Both sides of a move count. Missing history, unrelated revisions, an empty diff and unknown stack paths are refused. Workflow-only, pin-only and simulator-only changes stay hosted. An application compose change requests validation. Stack compose or Frigate changes require a plan.
* `plan.candidates` compares already rendered document pairs. Supply both revisions for each synthetic environment with identical project names and normalized paths. Represent a failed render as None. Include external Frigate configuration changes explicitly. An empty result means validation only. A nonempty result names review candidates without expanding dependencies. Changes to Home Assistant, shared configuration, build services or service removals require separate review.

Use `decide.decide` to bind both inputs to one immutable Git diff. The injected fixture renderer receives the committed Compose bytes at each endpoint and a read-only mapping from required variant names to synthetic values from the base commit. It must return a mapping containing exactly those names. No render runs for hosted-only changes or validation-only app changes. A Frigate-only change requires identical renders. Coupled namespace and volume consumers block a proposal. A nonempty selection must pass the manual scope checks with the same recovery snapshot and current environment digest in every variant. A new service requires a separate first install even if a stale image pin exists. Validation-only proposals have no scope. The returned digest identifies synthetic comparison evidence only. A fixed example checks that reordering mapping keys preserves the digest across test runs. The first commit introducing the variant file cannot use itself as a policy base.

The example environment file is hosted-only. Older Git versions without `--no-lazy-fetch` are refused. The temporary-repository test reports a skip on those machines, which does not count as full verification.

## Policy source

The A4 fixture uses `policy.base_policy` to read four regular modules and `variants.json` from a supplied base commit without checking it out. A mixed push replaces a module and adds another, then the fixture changes the working tree again. Only the base versions are returned. The helper treats these bytes as data.

This proves selection only. A trusted external caller must provide the authenticated event base and run its own reviewed loader and dependencies outside the candidate checkout. Never use the head revision to authorize itself. Missing base evidence blocks progression.

## Manual requests and recovery

Pass a parsed list and a synthetic rendered stack to `recovery.dispatch`. An empty list returns None for validation only, including on first install. An explicit list requires a known-good snapshot. Never pass an empty result to Compose. Unknown, duplicate, coupled, build and Home Assistant targets are refused.

The proposal captures the selected image IDs and digests for the saved Compose definition, environment contents and, only when selected, Frigate configuration. A rollback proposal rechecks these values against fresh evidence. Both plans require the same named services with dependency expansion and builds disabled. A rollback proposal leaves the release failed and does not establish that recovery ran.

A new service may appear in a comparison. Without a prior image pin it blocks the entire routine proposal, even when mixed with existing services. Use a separate first-install review.

The offline `bind_restore` check compares saved Compose bytes with the captured digest, requires a scoped image-only override, and verifies every selected image ID returned by an injected fixture resolver. Matching saved Frigate bytes are required only for a Frigate recovery. Only the bound result exposes recovery arguments. This tests the expected evidence shape. It does not validate real Docker resolution or authorize use of argument tuples as commands.

## Interpolation fixtures

The B3 tests run Compose config against fixed synthetic YAML in a temporary directory with isolated environment files and Docker configuration. One variant uses an explicit default and one supplies a different value. An unset variable warning or failed render blocks the comparison. The parity fixture also renders a temporary copy of the repository stack definition after checking its reviewed content digest. Only synthetic values are written to the temporary .env file. The positive case checks all nine services and the interpolated fields. The negative case omits an expected variable and must fail even if Compose exits successfully with a warning.

When the definition changes, review external file references, build contexts, interpolation and all environment inputs before updating the digest in test_compose_fixture.py. Stop if rendering could read outside the isolated fixture. Never copy a deployed environment file. This check does not establish a trusted CI boundary.

## Before integration

The existing workflow still controls releases. No result here permits deployment. Required follow-ups include hosted tests, base-owned workflow policy, actual rendering with unresolved-variable checks, first-install snapshot seeding, verified file and image capture, drift checks against the live environment, bounded execution and post-rollback health verification. Never put real environment contents in fixtures or reports.
