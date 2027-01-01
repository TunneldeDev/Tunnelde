//! Private forwarding sidebar operations. Only the native service has these
//! methods. Plugin mutations use their own write admission and the main tree.
use super::*;
use db::hosts::{self, HostScope::Forwarding};

impl<E: Effects> Hosts<'_, E> {
    fn write_forwarding<T>(
        &self,
        operation: impl FnOnce(&rusqlite::Connection) -> AppResult<T>,
    ) -> AppResult<T> {
        let result = self.admission.with(operation)?;
        self.effects.forwarding_changed();
        Ok(result)
    }

    pub fn delete_forwarding(&self, id: &str) -> AppResult<()> {
        self.delete_in_scope(id, Forwarding)
    }

    pub fn reorder_forwarding(&self, ids: &[String]) -> AppResult<()> {
        validate_order(ids)?;
        self.write_forwarding(|conn| hosts::reorder_hosts_in_scope(conn, ids, Forwarding))
    }

    pub fn move_forwarding_host(
        &self,
        id: &str,
        group_id: Option<&str>,
        favorite: bool,
        ids: &[String],
    ) -> AppResult<()> {
        validate_order(ids)?;
        if !ids.iter().any(|item| item == id) {
            return Err(AppError::NotFound("host.notFound".into()));
        }
        self.write_forwarding(|conn| hosts::move_forwarding_host(conn, id, group_id, favorite, ids))
    }

    pub fn favorite_forwarding_host(&self, id: &str, favorite: bool) -> AppResult<()> {
        self.write_forwarding(|conn| hosts::set_forwarding_favorite(conn, id, favorite))
    }

    pub fn create_forwarding_group(&self, input: GroupInput) -> AppResult<Group> {
        let (name, parent) = input.validate()?;
        self.write_forwarding(|conn| {
            hosts::create_group_in_scope(conn, &name, parent.as_deref(), Forwarding)
        })
    }

    pub fn update_forwarding_group(&self, id: &str, input: GroupInput) -> AppResult<Group> {
        let (name, parent) = input.validate()?;
        self.write_forwarding(|conn| {
            hosts::update_group_in_scope(conn, id, &name, parent.as_deref(), Forwarding)
        })
    }

    pub fn delete_forwarding_group(&self, id: &str) -> AppResult<()> {
        self.write_forwarding(|conn| hosts::delete_group_in_scope(conn, id, Forwarding))
    }

    pub fn reorder_forwarding_groups(&self, ids: &[String]) -> AppResult<()> {
        if ids.len() > 500 {
            return Err(AppError::validation("group.orderTooLarge"));
        }
        self.write_forwarding(|conn| hosts::reorder_groups_in_scope(conn, ids, Forwarding))
    }
}

fn validate_order(ids: &[String]) -> AppResult<()> {
    if ids.len() > 500 {
        return Err(AppError::validation("host.orderTooLarge"));
    }
    Ok(())
}
