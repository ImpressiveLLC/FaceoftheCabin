# W-25 offline zone migration

From this directory, with Python and Docker, run the checks in order. Stop at the first failure.

1. `python -m unittest test_image test_zones -v` runs the hosted CI contracts.
2. `python run_sim.py --check-config --full` validates the final YAML in a disposable container.
3. `python run_sim.py` exercises the migration with shortened presence timers.
4. `python run_sim.py --full` uses the unmodified package. Allow about 75 minutes for three-minute debounce periods, minute-long WiFi polls and five-minute heartbeat ticks.

The simulator binds to IPv4 loopback and owns a fresh configuration. It uses fake locations, an ephemeral local login and a file in place of MQTT. Use the default teardown. The optional `--keep` leaves that test environment running for diagnosis.

The built-in `zone.home` stays with core. The simulator creates Cabin and House through the UI collection API, deletes both, stops HA gracefully and starts the same container with YAML definitions. Exact IDs, names, synthetic geometry, passive flags, editability and the empty UI collection are checked. A synthetic mobile app sends GPS coordinates and accuracy. HA must calculate zone membership before the presence assertions can pass.

This covers delete-first migration in a clean fixture. It does not qualify a live inventory, a YAML-first overlap, a forced shutdown, a tracker restored from a real phone or references in unrelated integrations. No production configuration, installation, guide or training changes are required.
