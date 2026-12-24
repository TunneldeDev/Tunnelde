use super::*;
use crate::services::hosts::ssh_config::identities;

pub(crate) fn host_created(conn: &Connection, id: &str) -> AppResult<()> {
    identities::clear(conn, id)?;
    // New/reimported identity must never adopt an old logical-key credential.
    bindings::invalidate(conn, &Owner::host(id)?)
}

pub(crate) fn host_deleted(conn: &Connection, id: &str) -> AppResult<()> {
    identities::clear(conn, id)?;
    bindings::invalidate(conn, &Owner::host(id)?)
}

pub(crate) fn host_changed(conn: &Connection, previous: &Host, next: &Host) -> AppResult<()> {
    if previous.id != next.id
        || previous.protocol != next.protocol
        || previous.host != next.host
        || previous.port != next.port
        || previous.username != next.username
        || previous.auth_method != next.auth_method
        || previous.key_path != next.key_path
    {
        identities::clear(conn, &previous.id)?;
        conn.execute(
            "DELETE FROM desktop_host_options WHERE host_id=?1",
            [&previous.id],
        )?;
        // Destination/authentication identity changed: keep no implicit secret.
        bindings::invalidate(conn, &Owner::host(&previous.id)?)?;
    }
    Ok(())
}

pub(crate) fn route_changed(conn: &Connection, id: &str) -> AppResult<()> {
    // A route edit changes request authority, but preserves the destination's
    // credential. Rotation also rejects A -> B -> A configuration ABA.
    bindings::renew(conn, &Owner::host(id)?)
}

pub(crate) fn host_incarnation(conn: &Connection, id: &str) -> AppResult<Option<Uuid>> {
    Ok(bindings::capture(conn, &Owner::host(id)?)?.incarnation())
}
