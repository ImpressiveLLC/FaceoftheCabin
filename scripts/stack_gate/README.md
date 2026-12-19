# Offline production stack decision tests

Run `python -m unittest discover -v` in this directory with Python 3.12+ and a recent Git supporting `--no-lazy-fetch`. The tests use a temporary local Git repository and synthetic dictionaries. No Docker, credentials, host access or running services are needed.

This is the first design slice of #970. It changes no release behavior. Neither module issues commands to the stack.

* `route.classify_push` compares the event before and after commits. Both sides of a move count. Missing history, unrelated revisions, an empty diff and unknown stack paths are refused. Workflow-only, pin-only and simulator-only changes stay hosted. An application compose change requests validation. Stack compose or Frigate changes require a plan.
* `plan.candidates` compares already rendered document pairs. Supply both revisions for each synthetic environment with identical project names and normalized paths. Represent a failed render as None. Include external Frigate configuration changes explicitly. An empty result means validation only. A nonempty result names review candidates without expanding dependencies. Changes to Home Assistant, shared configuration, build services or service removals require separate review.

The caller must eventually derive both routing and external configuration evidence from the same trusted base-to-head diff. Before integration, cover base-owned workflow policy, actual rendering and unresolved variables, manual dispatch, first install, image and environment evidence, rollback and named service constraints for both directions. No result here permits deployment. The existing workflow still controls releases.
