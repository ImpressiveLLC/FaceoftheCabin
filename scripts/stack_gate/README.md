# Offline production stack decision tests

Run `python -m unittest discover -v` in this directory with Python 3.12+ and a recent Git supporting `--no-lazy-fetch`. The tests use a temporary local Git repository and synthetic dictionaries. No Docker, credentials, host access or running services are needed.

This is the first design slice of #970. It changes no release behavior. Neither module issues commands to the stack.

* `route.changed_paths` compares the event before and after commits. Both sides of a move count. Missing history, unrelated revisions, an empty diff and unknown stack paths are refused. Workflow-only, pin-only and simulator-only changes stay hosted. An application compose change requests validation. Stack compose or Frigate changes require a plan.
* `plan.candidates` compares already rendered document pairs. Supply both revisions for each synthetic environment with identical project names and normalized paths. Represent a failed render as None. Include external Frigate configuration changes explicitly. An empty result means validation only. A nonempty result names review candidates without expanding dependencies. Changes to Home Assistant, shared configuration, build services or service removals require separate review.

Use `decide.decide` to bind both inputs to one immutable Git diff. The injected fixture renderer receives the committed Compose bytes at each endpoint and a frozen set of required variant names. It must return a mapping containing exactly those names. No render runs for hosted-only changes or validation-only app changes. A Frigate-only change requires identical renders. Coupled namespace and volume consumers block a proposal. The returned digest identifies synthetic evidence only.

The example environment file is hosted-only. Older Git versions without `--no-lazy-fetch` are refused. The temporary-repository test reports a skip on those machines, which does not count as full verification. Before integration, cover base-owned workflow policy, actual rendering and unresolved variables, manual dispatch, first install, image and environment evidence, rollback and named service constraints for both directions. No result here permits deployment. The existing workflow still controls releases.
