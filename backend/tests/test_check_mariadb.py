import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

from check_mariadb import is_supported_mariadb_version, parse_mariadb_version  # noqa: E402


class MariaDbPreflightVersionTests(unittest.TestCase):
    def test_accepts_xampp_mariadb_10_11_and_newer(self):
        self.assertEqual(parse_mariadb_version("10.11.8-MariaDB"), (10, 11, 8))
        self.assertTrue(is_supported_mariadb_version("10.11.8-MariaDB"))
        self.assertTrue(is_supported_mariadb_version("11.4.2-MariaDB-ubu2404"))

    def test_rejects_older_mariadb_and_non_mariadb(self):
        self.assertFalse(is_supported_mariadb_version("10.4.32-MariaDB"))
        self.assertFalse(is_supported_mariadb_version("8.0.36"))
        self.assertIsNone(parse_mariadb_version("8.0.36"))
        self.assertFalse(is_supported_mariadb_version(""))


if __name__ == "__main__":
    unittest.main()
