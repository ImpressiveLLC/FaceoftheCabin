import unittest
from unittest.mock import Mock, patch

from run_sim import CABIN, Sim


class ZoneTests(unittest.TestCase):
    def setUp(self):
        self.sim = Sim(False)
        self.addCleanup(self.sim.cfg.rmdir)
        self.sim.webhook_id = "synthetic"

    def test_membership_is_observed_never_supplied(self):
        sim = self.sim
        attrs = dict(latitude=CABIN[0], longitude=CABIN[1], in_zones=["zone.cabin"])
        sim.http = Mock(return_value={"attributes": attrs})
        sim.phone_at(CABIN, ["zone.cabin"])
        self.assertEqual(sim.http.call_args_list[0].args, (
            "POST", "/api/webhook/synthetic",
            {"type": "update_location", "data": {"gps": list(CABIN), "gps_accuracy": 10}}))
        self.assertFalse(sim.http.call_args_list[0].kwargs["auth"])

    def test_missing_membership_is_not_away(self):
        sim = self.sim
        sim.http = Mock(return_value={"attributes": dict(latitude=CABIN[0], longitude=CABIN[1])})
        with patch("run_sim.time.monotonic", side_effect=[0, 10]):
            with self.assertRaisesRegex(AssertionError, "in_zones"):
                sim.phone_at(CABIN, [])

    def test_zone_migration_rejects_wrong_id_name_origin_or_geometry(self):
        home = dict(latitude=10, longitude=10, radius=100, passive=False, friendly_name="Home", editable=True)
        cabin = dict(home, latitude=CABIN[0], longitude=CABIN[1], friendly_name="Cabin", editable=False)
        expected = {"zone.home": (10, 10, 100, False), "zone.cabin": (*CABIN, 100, False)}
        for key, a, b in [
            ("zone.cabin_2", home, cabin),
            ("zone.cabin", dict(home, friendly_name="Other"), cabin),
            ("zone.cabin", dict(home, latitude=11), cabin),
            ("zone.cabin", home, dict(cabin, editable=True)),
            ("zone.cabin", home, dict(cabin, passive=True)),
        ]:
            with self.subTest(key=key, home=a, cabin=b):
                self.sim.http = Mock(return_value=[{"entity_id": "zone.home", "attributes": a},
                                                   {"entity_id": key, "attributes": b}])
                with self.assertRaises(AssertionError):
                    self.sim.check_zones("YAML", expected, editable=False)

    @patch("run_sim.subprocess.run")
    def test_no_yaml_if_collection_remains_or_shutdown_failed(self, docker):
        sim = self.sim
        sim.container_id = "test-only"
        sim.check_zones = Mock()
        for remaining, exit_code in [([{"id": "cabin"}], "0"), ([], "137")]:
            with self.subTest(remaining=remaining, exit_code=exit_code):
                docker.reset_mock()
                docker.return_value.stdout = exit_code
                sim.zone_commands = Mock(side_effect=[[{"id": "cabin"}, {"id": "house"}], [], [remaining]])
                with self.assertRaisesRegex(AssertionError, "collection|shutdown"):
                    sim.migrate_zones()
                if remaining:
                    docker.assert_not_called()
                self.assertFalse(any(c.args[0][1] == "start" for c in docker.call_args_list))
