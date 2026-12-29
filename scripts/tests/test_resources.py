import fcntl
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from testing import resources
from testing.resources import PORT_BLOCK, PORTS, Resources, lock, new_run, port_order, release_port, reserve_port


class Docker:
    """Records docker commands and answers `inspect` with a label per container."""

    def __init__(self, labels, kill=(0, "")):
        self.labels, self.kill, self.commands = labels, kill, []

    def __call__(self, command, **kwargs):
        command = list(map(str, command))
        self.commands.append(command)
        if command[:2] == ["docker", "inspect"]:
            name = command[-1]
            if name not in self.labels:
                return 1, f"Error: No such object: {name}"
            return 0, self.labels[name] + "\n"
        return self.kill if command[:2] == ["docker", "kill"] else (0, "")


class ResourceTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name).resolve()
        self.registry = self.root / "ports"
        self.directory = new_run(self.root)
        self.run_id = self.directory.name

    def tearDown(self):
        self.temporary.cleanup()

    def owned(self, **manifest):
        base = {"version": 1, "root": str(self.root), "run_id": self.run_id, "pid": 1, "process_identity": "",
                "containers": [], "ports": [], "processes": [], "complete": False}
        return Resources(self.directory, self.root, {**base, **manifest}, registry_dir=self.registry)

    def test_a_manifest_naming_a_foreign_container_is_refused(self):
        with self.assertRaisesRegex(RuntimeError, "Foreign container"):
            self.owned(containers=[{"name": "familyfi-db", "platform": "host"}])
        with self.assertRaisesRegex(RuntimeError, "Foreign port"):
            self.owned(ports=["someone-else/host"])

    def test_a_manifest_from_another_worktree_is_refused(self):
        with self.assertRaisesRegex(RuntimeError, "does not belong"):
            Resources(self.directory, self.root, {"root": "/elsewhere", "run_id": self.run_id, "containers": [],
                                                  "ports": [], "processes": []})

    def test_cleanup_removes_only_this_runs_labelled_containers(self):
        mine = f"familyfi-test-{self.run_id}-host"
        docker = Docker({mine: self.run_id})
        owned = self.owned(containers=[{"name": mine, "platform": "host", "ready": True}])
        with mock.patch.object(resources, "run", docker):
            owned.cleanup()
        # Told to stop, and not waited on: a busy disk must not fail a run that passed. `docker kill`
        # with no signal, or with SIGKILL, waits until the container's files are unmounted.
        self.assertEqual(docker.commands[-1], ["docker", "kill", "--signal=QUIT", mine])
        self.assertEqual(json.loads((self.directory / "manifest.json").read_text())["containers"], [])

    def test_cleanup_kills_a_database_that_never_came_up(self):
        # The image's setup script, which runs first, ignores the signal PostgreSQL stops on.
        mine = f"familyfi-test-{self.run_id}-host"
        docker = Docker({mine: self.run_id})
        owned = self.owned(containers=[{"name": mine, "platform": "host"}])
        with mock.patch.object(resources, "run", docker):
            owned.cleanup()
        self.assertEqual(docker.commands[-1], ["docker", "kill", mine])

    def test_cleanup_refuses_a_container_labelled_for_another_run(self):
        mine = f"familyfi-test-{self.run_id}-host"
        docker = Docker({mine: "0" * 32})
        owned = self.owned(containers=[{"name": mine, "platform": "host"}])
        with mock.patch.object(resources, "run", docker), self.assertRaisesRegex(RuntimeError, "ownership mismatch"):
            owned.cleanup()
        self.assertFalse(any(c[1] in ("kill", "rm") for c in docker.commands))
        self.assertEqual(len(owned.manifest["containers"]), 1)

    def test_cleanup_deletes_a_container_that_never_started(self):
        mine = f"familyfi-test-{self.run_id}-host"
        docker = Docker({mine: self.run_id}, kill=(1, f"Error: Container {mine} is not running"))
        owned = self.owned(containers=[{"name": mine, "platform": "host"}])
        with mock.patch.object(resources, "run", docker):
            owned.cleanup()
        self.assertEqual(docker.commands[-1], ["docker", "rm", "--force", "--volumes", mine])

    def test_cleanup_that_cannot_stop_a_container_fails(self):
        mine = f"familyfi-test-{self.run_id}-host"
        owned = self.owned(containers=[{"name": mine, "platform": "host"}])
        with mock.patch.object(resources, "run", Docker({mine: self.run_id}, kill=(1, "permission denied"))), \
                self.assertRaisesRegex(RuntimeError, "permission denied"):
            owned.cleanup()
        self.assertEqual(len(owned.manifest["containers"]), 1)

    def test_no_job_can_prune_docker_while_the_database_image_may_download(self):
        lock_file, held = self.root / "docker-lock", []
        name = f"familyfi-test-{self.run_id}-host"
        owned = self.owned()

        def docker(command, **kwargs):
            if command[1] == "run":
                with lock_file.open() as other:
                    try:
                        fcntl.flock(other, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    except BlockingIOError:
                        held.append(command[1])
            return "127.0.0.1:5000" if command[1] == "port" else "healthy"
        with mock.patch.dict(os.environ, {"FAMILYFI_DOCKER_LOCK": str(lock_file)}), \
                mock.patch.object(owned, "command", docker):
            env = owned.database("host", {"POSTGRES_USER": "u", "POSTGRES_DB": "d"})
        self.assertEqual((held, env["POSTGRES_PORT"]), (["run"], "5000"))
        self.assertEqual(owned.manifest["containers"], [{"name": name, "platform": "host", "ready": True}])
        with lock_file.open() as other:
            fcntl.flock(other, fcntl.LOCK_EX | fcntl.LOCK_NB)

    def test_cleanup_of_an_already_removed_container_succeeds(self):
        mine = f"familyfi-test-{self.run_id}-phone"
        owned = self.owned(containers=[{"name": mine, "platform": "phone"}])
        with mock.patch.object(resources, "run", Docker({})):
            owned.cleanup()
        self.assertEqual(owned.manifest["containers"], [])

    def test_cleanup_of_one_platform_leaves_the_others(self):
        host, phone = (f"familyfi-test-{self.run_id}-{p}" for p in ("host", "phone"))
        owned = self.owned(containers=[{"name": host, "platform": "host"}, {"name": phone, "platform": "phone"}])
        with mock.patch.object(resources, "run", Docker({host: self.run_id, phone: self.run_id})):
            owned.cleanup("phone")
        self.assertEqual([c["name"] for c in owned.manifest["containers"]], [host])

    def test_ports_are_distinct_until_released(self):
        first = reserve_port("a/desktop", self.registry)
        second = reserve_port("b/desktop", self.registry)
        self.assertNotEqual(first, second)
        release_port("a/desktop", self.registry)
        self.assertEqual(reserve_port("c/desktop", self.registry), first)

    def test_two_machine_users_start_from_different_ports(self):
        # Each CI runner is its own user with its own registry, so nothing but the port order keeps
        # two runners' servers apart until one of them is listening.
        other = Path(self.directory) / "other-registry"
        first = reserve_port("a/desktop", self.registry, uid=1001)
        second = reserve_port("b/desktop", other, uid=1002)
        self.assertNotEqual(first, second)
        self.assertGreaterEqual(abs(first - second), PORT_BLOCK - 1)

    def test_every_users_first_block_stays_below_the_ports_the_kernel_and_docker_hand_out(self):
        for uid in range(len(PORTS) // PORT_BLOCK + 1):
            order = port_order(uid)
            self.assertEqual(sorted(order), list(PORTS))
            self.assertLess(max(order[:PORT_BLOCK]), 32768)

    def test_a_second_invocation_in_one_worktree_is_refused_with_the_holder(self):
        with lock(self.root) as holder:
            holder.write(self.run_id); holder.flush()
            with self.assertRaisesRegex(RuntimeError, self.run_id):
                with lock(self.root):
                    pass

    def test_test_processes_never_see_a_developer_database_url(self):
        with mock.patch.dict("os.environ", {"DATABASE_URL": "postgresql://household"}):
            env = self.owned().test_env("host", "Pacific/Kiritimati")
        self.assertNotIn("DATABASE_URL", env)
        self.assertEqual((env["POSTGRES_DB"], env["TZ"]), ("familyfi_test", "Pacific/Kiritimati"))
        self.assertEqual(len(env["FAMILYFI_ENCRYPTION_KEY"]), 64)


if __name__ == "__main__":
    unittest.main()
