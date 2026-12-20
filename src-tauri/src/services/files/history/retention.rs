use super::*;

pub(super) fn retained(root: &str, id: &str, index: usize, remote: bool) -> String {
    if remote {
        format!("{}/{id}/{index}", root.trim_end_matches('/'))
    } else {
        std::path::Path::new(root)
            .join(id)
            .join(index.to_string())
            .to_string_lossy()
            .into_owned()
    }
}

fn legacy(row: &Record, step: &Step, index: usize, remote: bool) -> bool {
    let name = format!(".tunnelde-undo-{}-{index}", row.id);
    if remote {
        step.from
            .rsplit_once('/')
            .is_some_and(|(parent, _)| step.to == format!("{parent}/{name}"))
    } else {
        std::path::Path::new(&step.from)
            .parent()
            .is_some_and(|parent| parent.join(name) == std::path::Path::new(&step.to))
    }
}

/// A persisted cleanup intent remains retryable until every retained byte is gone.
/// Never scan for matching filenames or remove ordinary move destinations.
pub(super) async fn forget(
    store: &Store,
    records: &mut Vec<Record>,
    index: usize,
    backend: &impl Backend,
    root: &str,
    remote: bool,
) -> AppResult<()> {
    stack::ensure_settled(&records[index])?;
    records[index].forgetting = true;
    store.save(records).await?;
    let row = &records[index];
    for (step_index, step) in row.steps.iter().take(row.completed).enumerate() {
        let managed = step.retained && step.to == retained(root, &row.id, step_index, remote);
        if !managed && !legacy(row, step, step_index, remote) {
            if step.retained {
                return Err(failed("sftp.fileChanged"));
            }
            continue;
        }
        if backend.directory(&step.to).await?.is_none() {
            continue;
        }
        let actual = backend.identity(&step.to).await?;
        if step.identity.is_none() || actual != step.identity {
            return Err(failed("sftp.fileChanged"));
        }
        backend.remove(&step.to).await?;
    }
    records.remove(index);
    store.save(records).await
}
