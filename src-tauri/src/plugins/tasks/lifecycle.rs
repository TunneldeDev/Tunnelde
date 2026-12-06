//! Runtime-owned process observation and cooperative cancellation.
use super::*;
pub(in crate::plugins) fn owned_resources(plugin: &str, generation: u64) -> Vec<(String, bool)> {
    lock()
        .iter()
        .filter(|(_, t)| t.plugin == plugin && t.generation == generation && t.status == "running")
        .map(|(id, t)| (id.clone(), *t.cancel.borrow()))
        .collect()
}
pub(in crate::plugins) fn cancel_owned_resource(plugin: &str, generation: u64, id: &str) -> bool {
    let tasks = lock();
    let Some(task) = tasks
        .get(id)
        .filter(|t| t.plugin == plugin && t.generation == generation && t.status == "running")
    else {
        return false;
    };
    task.cancel.send_replace(true);
    true
}

#[cfg(test)]
mod tests;
