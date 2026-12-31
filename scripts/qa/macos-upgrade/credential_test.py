import json
import sqlite3
import unittest
from credential import credential_identity
from profile import read_records

HOST = "9694d335-6ed3-44c6-9a69-3618c092ccc5"
ITEM = "24647adc-9ccb-4c5b-b7ad-879a62f03c9c"
REV = "f348be40-465b-4e92-8153-ad5a780f089d"


class CredentialIdentityTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)

    def tables(self):
        self.db.executescript("""
            CREATE TABLE credential_bindings(kind, owner, revision, item, incarnation, legacy);
            CREATE TABLE credential_operations(id, kind, owner, phase);
        """)

    def binding(self, item=ITEM, legacy=0, revision=REV, incarnation=None):
        self.db.execute("INSERT INTO credential_bindings VALUES ('host',?,?,?,?,?)",
                        (HOST, revision, item, incarnation, legacy))

    def test_identity_before_plugin_installation_does_not_require_a_package(self):
        self.tables()
        self.binding()
        self.db.execute("INSERT INTO credential_operations VALUES (?,'host',?,'published')", (ITEM, HOST))
        identity = {"kind": "immutable", "id": ITEM}
        self.assertEqual(read_records(self.db, HOST, identity_only=True),
                         {"credentialIdentity": identity, "readOnly": True})
        # Later snapshots must still read the rest of the profile.
        self.db.executescript("""
            CREATE TABLE settings(key, value);
            CREATE TABLE command_history(id, host_id, command, executed_at);
            INSERT INTO settings VALUES ('settings.profiles.v1', '[{"name":"fixture"}]');
        """)
        full = read_records(self.db, HOST)
        self.assertEqual(full["credentialIdentity"], identity)
        self.assertEqual(full["profiles"], [{"name": "fixture"}])

    def test_unified_fixture_requires_published_host_record_and_device_identity(self):
        self.tables()
        self.binding()
        self.db.execute("INSERT INTO credential_operations VALUES (?,'host',?,'published')", (ITEM, HOST))
        self.db.executescript("""
            CREATE TABLE vault_security(id, configuration);
            CREATE TABLE vault_records(identity, ciphertext);
        """)
        config = {"id": REV, "mode": "unified", "version": 1, "enabled": False,
                  "device": "tunnelde.vault.device.v1:" + REV, "migration": None}
        self.db.execute("INSERT INTO vault_security VALUES (1,?)", (json.dumps(config),))
        with self.assertRaises(ValueError):
            read_records(self.db, HOST, identity_only=True)
        self.db.execute("INSERT INTO vault_records VALUES (?, 'opaque')", ("tunnelde.credential.v1:" + ITEM,))
        self.assertEqual(read_records(self.db, HOST, identity_only=True),
                         {"credentialIdentity": {"kind": "immutable", "id": ITEM, "vaultId": REV},
                          "readOnly": True})
        for patch in [{"id": "../other"}, {"mode": "unknown"}, {"enabled": True},
                      {"device": None}, {"device": "tunnelde.vault.device.v1:" + HOST},
                      {"device": "other"}, {"migration": {}}, {"version": 2}]:
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                self.db.execute("UPDATE vault_security SET configuration=?", (json.dumps({**config, **patch}),))
                read_records(self.db, HOST, identity_only=True)
        self.db.execute("UPDATE vault_security SET configuration=?", (json.dumps({**config, "mode": "original", "device": None}),))
        self.assertEqual(read_records(self.db, HOST, identity_only=True)["credentialIdentity"],
                         {"kind": "immutable", "id": ITEM})

    def test_legacy_without_schema_or_binding(self):
        self.assertEqual(credential_identity(self.db, HOST), {"kind": "legacy", "id": HOST})
        self.tables()
        self.assertEqual(credential_identity(self.db, HOST), {"kind": "legacy", "id": HOST})
        self.binding(item=None, legacy=1)
        self.assertEqual(credential_identity(self.db, HOST), {"kind": "legacy", "id": HOST})

    def test_published_immutable_item(self):
        self.tables()
        self.binding()
        self.db.execute("INSERT INTO credential_operations VALUES (?,'host',?,'published')", (ITEM, HOST))
        before = self.db.total_changes
        self.assertEqual(credential_identity(self.db, HOST), {"kind": "immutable", "id": ITEM})
        self.assertEqual(self.db.total_changes, before)

    def test_tombstone_cannot_fall_back_to_legacy(self):
        self.tables()
        self.binding(item=None)
        with self.assertRaisesRegex(ValueError, "forgotten"):
            credential_identity(self.db, HOST)

    def test_invalid_metadata_cannot_fall_back(self):
        self.tables()
        for kwargs in [{"legacy": 1}, {"legacy": 2}, {"item": "other"},
                       {"revision": "other"}, {"incarnation": "other"}]:
            with self.subTest(kwargs=kwargs):
                self.db.execute("DELETE FROM credential_bindings")
                self.binding(**kwargs)
                with self.assertRaises(ValueError):
                    credential_identity(self.db, HOST)

    def test_unpublished_wrong_owner_and_duplicate_operations_reject(self):
        self.tables()
        self.binding()
        for rows in [[], [(ITEM, "host", HOST, "intent")],
                     [(ITEM, "proxy", HOST, "published")],
                     [(ITEM, "host", REV, "published")],
                     [(ITEM, "host", HOST, "published")] * 2]:
            with self.subTest(rows=rows):
                self.db.execute("DELETE FROM credential_operations")
                self.db.executemany("INSERT INTO credential_operations VALUES (?,?,?,?)", rows)
                with self.assertRaises(ValueError):
                    credential_identity(self.db, HOST)

    def test_invalid_host_is_rejected_before_lookup(self):
        for host in ["../other", HOST.upper(), "tunnelde.credential.v1:" + ITEM]:
            with self.subTest(host=host), self.assertRaises(ValueError):
                credential_identity(self.db, host)


if __name__ == "__main__":
    unittest.main()
