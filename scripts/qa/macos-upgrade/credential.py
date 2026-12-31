"""Resolve only a synthetic host's credential identity; never read OS secrets."""
import uuid


def canonical_uuid(value, version=None):
    parsed = uuid.UUID(value)
    if str(parsed) != value or (version is not None and parsed.version != version):
        raise ValueError("Noncanonical credential identity")
    return value


def credential_identity(connection, host):
    canonical_uuid(host)
    table = connection.execute(
        "SELECT type FROM sqlite_master WHERE name='credential_bindings'"
    ).fetchone()
    if table is None:
        return {"kind": "legacy", "id": host}
    if table != ("table",):
        raise ValueError("Invalid credential binding table")
    row = connection.execute(
        "SELECT revision, item, incarnation, legacy FROM credential_bindings "
        "WHERE kind='host' AND owner=?", (host,)
    ).fetchone()
    if row is None:
        return {"kind": "legacy", "id": host}
    revision, item, incarnation, legacy = row
    canonical_uuid(revision, 4)
    if incarnation is not None:
        canonical_uuid(incarnation, 4)
    if legacy not in (0, 1) or (legacy == 1 and item is not None):
        raise ValueError("Invalid credential binding")
    if item is not None:
        canonical_uuid(item, 4)
        published = connection.execute(
            "SELECT 1 FROM credential_operations "
            "WHERE id=? AND kind='host' AND owner=? AND phase='published'", (item, host)
        ).fetchall()
        if published != [(1,)]:
            raise ValueError("Credential item is not uniquely published for this host")
        return {"kind": "immutable", "id": item}
    if legacy == 1:
        return {"kind": "legacy", "id": host}
    raise ValueError("Synthetic credential was forgotten")


def hosted_identity(connection, host):
    """Resolve the seeded host and the keychain reference of a fresh hosted profile."""
    binding = credential_identity(connection, host)
    if not connection.execute("SELECT 1 FROM sqlite_master WHERE name='vault_security'").fetchone():
        return binding
    # Select only public configuration metadata. The fixture never enables
    # app protection, rotates the device entry, or initiates a migration.
    rows = connection.execute("""
        SELECT json_extract(configuration, '$.version'), json_extract(configuration, '$.mode'),
               json_extract(configuration, '$.id'), json_type(configuration, '$.enabled'),
               json_extract(configuration, '$.device'), json_type(configuration, '$.migration')
        FROM vault_security WHERE id=1
    """).fetchall()
    if len(rows) != 1:
        raise ValueError("Expected one hosted vault configuration")
    version, mode, identifier, enabled, device, migration = rows[0]
    if (version != 1 or mode not in ("original", "unified") or enabled != "false"
            or migration != "null"):
        raise ValueError("Unexpected hosted vault configuration")
    canonical_uuid(identifier, 4)
    if mode == "original":
        return binding
    if device != "tunnelde.vault.device.v1:" + identifier:
        raise ValueError("Expected the persisted device entry of the fresh vault")
    account = ("tunnelde.credential.v1:" if binding["kind"] == "immutable" else "") + binding["id"]
    present = connection.execute(
        "SELECT 1 FROM vault_records WHERE identity=? AND length(ciphertext)>0", (account,)
    ).fetchall()
    if present != [(1,)]:
        raise ValueError("Expected one populated synthetic host record")
    return {**binding, "vaultId": identifier}
