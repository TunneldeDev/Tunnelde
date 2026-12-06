//! Native-only migration bridge. No raw credential command is exposed to plugins.
use super::*;
use zeroize::Zeroizing;

enum Authority {
    Host(authority::HostAuthority),
    Proxy(authority::ProxyAuthority),
}
pub(crate) struct Write {
    pub label: String,
    authority: Authority,
    secret: Zeroizing<String>,
}
impl Write {
    pub(crate) fn host_at(
        conn: &rusqlite::Connection,
        id: &str,
        label: String,
        secret: String,
    ) -> AppResult<Self> {
        Ok(Self {
            label,
            authority: Authority::Host(authority::HostAuthority::capture(conn, id)?),
            secret: Zeroizing::new(secret),
        })
    }
    pub(crate) fn proxy_at(
        conn: &rusqlite::Connection,
        profile: &crate::network::ProxyProfile,
        secret: String,
    ) -> AppResult<Self> {
        Ok(Self {
            label: profile.name.clone(),
            authority: Authority::Proxy(authority::ProxyAuthority::capture(conn, profile)?),
            secret: Zeroizing::new(secret),
        })
    }
    pub(crate) fn save(&self, state: &AppState) -> AppResult<()> {
        self.save_with(&state.db, &state.vault, state.credentials.run)
    }
    fn save_with<P: native::Platform>(
        &self,
        db: &crate::db::Database,
        platform: &P,
        run: uuid::Uuid,
    ) -> AppResult<()> {
        let service = native::Service::new(db, platform, run)?;
        match &self.authority {
            Authority::Host(authority) => {
                let request = service.capture(
                    bindings::Owner::host(&authority.id)?,
                    || Ok(()),
                    |conn| authority.check(conn),
                )?;
                service.require_binding(&request, &authority.binding)?;
                service.save_after_admission(&request, &self.secret)
            }
            Authority::Proxy(authority) => {
                let request = service.capture(
                    bindings::Owner::proxy(&authority.profile.id)?,
                    || Ok(()),
                    |conn| authority.check(conn),
                )?;
                service.require_binding(&request, &authority.binding)?;
                service.save_after_admission(&request, &self.secret)
            }
        }
    }
}
pub(crate) fn read_host(
    state: &AppState,
    expected: &crate::models::Host,
) -> AppResult<Option<String>> {
    let authority = state.db.with(|conn| {
        let current = crate::db::hosts::find_host(conn, &expected.id)?;
        if serde_json::to_vec(&current)? != serde_json::to_vec(expected)? {
            return Err(crate::error::AppError::validation("hostTransfer.changed"));
        }
        authority::HostAuthority::capture(conn, &expected.id)
    })?;
    let service = native::Service::new(&state.db, &state.vault, state.credentials.run)?;
    let request = service.capture(
        bindings::Owner::host(&expected.id)?,
        || Ok(()),
        |conn| authority.check(conn),
    )?;
    service.require_binding(&request, &authority.binding)?;
    service.read_after_admission(&request)
}

#[cfg(test)]
mod tests;
