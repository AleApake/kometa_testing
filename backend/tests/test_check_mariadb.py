import os
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

from check_mariadb import (  # noqa: E402
    get_db_config,
    is_supported_mariadb_version,
    parse_mariadb_version,
    validate_mariadb,
)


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

    def test_db_config_defaults_to_kometa_db_and_port_3307(self):
        with patch.dict(os.environ, {}, clear=True):
            cfg = get_db_config()
            self.assertEqual(cfg["host"], "127.0.0.1")
            self.assertEqual(cfg["port"], 3307)
            self.assertEqual(cfg["user"], "kometa_django")
            self.assertEqual(cfg["database"], "kometa_db")

    def test_db_config_reads_custom_env_port(self):
        with patch.dict(os.environ, {"DB_PORT": "3308", "DB_NAME": "kometa_db", "DB_USER": "kometa_django"}, clear=True):
            cfg = get_db_config()
            self.assertEqual(cfg["port"], 3308)

    def test_validate_mariadb_rejects_sqlite_mode_and_checks_port_3307(self):
        with patch.dict(os.environ, {"DJANGO_TEST_SQLITE": "1"}, clear=False):
            self.assertEqual(validate_mariadb(), 2)

        fake_cursor = MagicMock()
        fake_cursor.fetchone.return_value = ("10.11.8-MariaDB", "kometa_db", "utf8mb4")
        fake_conn = MagicMock()
        fake_conn.cursor.return_value = fake_cursor

        with (
            patch.dict(
                os.environ,
                {"DB_PASSWORD": "secret", "DB_HOST": "127.0.0.1", "DB_PORT": "3307", "DB_NAME": "kometa_db"},
                clear=True,
            ),
            patch("check_mariadb.load_dotenv", return_value=True),
            patch("check_mariadb.socket.create_connection") as mock_sock,
            patch("check_mariadb._open_mysql_connection", return_value=fake_conn) as mock_db,
        ):
            mock_sock.return_value.__enter__.return_value = None
            rc = validate_mariadb()
            self.assertEqual(rc, 0)
            mock_sock.assert_called_once_with(("127.0.0.1", 3307), timeout=5)
            mock_db.assert_called_once_with("127.0.0.1", 3307, "kometa_django", "secret", "kometa_db", 10)


if __name__ == "__main__":
    unittest.main()
