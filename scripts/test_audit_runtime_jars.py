"""Local ZIP and HTTP fixtures only. No claim about a real OSV response."""
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from audit_runtime_jars import inventory, query_osv


class RuntimeAuditTest(unittest.TestCase):
    def setUp(self):
        case = tempfile.TemporaryDirectory()
        self.addCleanup(case.cleanup)
        self.home = Path(case.name)
        self.repo = self.home / "repository"
        self.jar = self.home / "app.jar"
        boot = self.repo / "org/springframework/boot"
        app = boot / "spring-boot/1.0/spring-boot-1.0.jar"
        app.parent.mkdir(parents=True)
        app.write_bytes(b"base")
        loader = boot / "spring-boot-loader-tools/1.0/spring-boot-loader-tools-1.0.jar"
        loader.parent.mkdir(parents=True)
        with zipfile.ZipFile(loader, "w") as z:
            z.writestr("META-INF/jarmode/spring-boot-jarmode-tools.jar", b"tools")

    def package(self, tools, duplicate=False):
        with zipfile.ZipFile(self.jar, "w") as z:
            z.writestr("BOOT-INF/lib/spring-boot-1.0.jar", b"base")
            z.writestr("BOOT-INF/lib/spring-boot-jarmode-tools-1.0.jar", tools)
            if duplicate:
                z.writestr("BOOT-INF/lib/extra/spring-boot-1.0.jar", b"other")

    def test_packager_nested_bytes_must_match(self):
        self.package(b"tools")
        self.assertEqual(2, len(inventory(self.jar, self.repo)))
        self.package(b"different")
        with self.assertRaisesRegex(ValueError, "No local Maven cache match"):
            inventory(self.jar, self.repo)

    def test_duplicate_filenames_cannot_mask_a_library(self):
        self.package(b"tools", duplicate=True)
        with self.assertRaisesRegex(ValueError, "Duplicate library"):
            inventory(self.jar, self.repo)

    def test_partial_or_failed_lookup_cannot_be_reported_as_clean(self):
        for rows in ([], [{"error": "unavailable"}], [{"next_page_token": "more"}], [{"vulns": None}]):
            with self.subTest(rows=rows), patch("audit_runtime_jars.urllib.request.urlopen",
                    return_value=io.BytesIO(json.dumps({"results": rows}).encode())):
                with self.assertRaisesRegex(ValueError, "partial"):
                    query_osv([{"name": "org.example:lib", "version": "1.0"}])

    def test_only_public_coordinates_leave_the_audit(self):
        item = {"name": "org.example:lib", "version": "1.0", "sha256": "local-data"}
        with patch("audit_runtime_jars.urllib.request.urlopen",
                   return_value=io.BytesIO(b'{"results":[{}]}')) as client:
            query_osv([item])
            self.assertEqual({"queries": [{"package": {"ecosystem": "Maven", "name": item["name"]},
                                          "version": item["version"]}]}, json.loads(client.call_args.args[0].data))
            self.assertEqual([], item["advisories"])
        with patch("audit_runtime_jars.urllib.request.urlopen") as client:
            with self.assertRaisesRegex(ValueError, "Project artifacts"):
                query_osv([{"name": "io.typeforge:classroom", "version": "local"}])
            client.assert_not_called()
