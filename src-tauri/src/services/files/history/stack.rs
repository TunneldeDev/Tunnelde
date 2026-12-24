use super::*;

pub(super) fn ensure_settled(row: &Record) -> AppResult<()> {
    if row.pending {
        return Err(failed("sftp.historyUncertain"));
    }
    Ok(())
}

pub(super) fn selected(
    records: &[Record],
    source: &Option<SessionIdentity>,
    undo: bool,
) -> Option<usize> {
    if records
        .iter()
        .any(|r| matching(r, source) && (r.pending || r.forgetting))
    {
        return None;
    }
    if undo {
        records
            .iter()
            .rposition(|r| matching(r, source) && r.completed > 0)
    } else {
        records
            .iter()
            .position(|r| matching(r, source) && r.completed < r.steps.len())
    }
}

pub(super) fn head(
    records: &[Record],
    source: &Option<SessionIdentity>,
    id: &str,
) -> AppResult<usize> {
    let index = records
        .iter()
        .rposition(|row| matching(row, source))
        .ok_or_else(|| failed("sftp.historyEmpty"))?;
    if records[index].id != id {
        return Err(failed("sftp.historyChanged"));
    }
    Ok(index)
}

pub(super) fn target(
    records: &[Record],
    source: &Option<SessionIdentity>,
    id: &str,
    undo: bool,
) -> AppResult<usize> {
    let index = selected(records, source, undo).ok_or_else(|| failed("sftp.historyEmpty"))?;
    if records[index].id != id {
        return Err(failed("sftp.historyChanged"));
    }
    Ok(index)
}

/// Keep the actionable cursor visible even after more than fifty undos.
pub(super) fn entries(records: &[Record], source: &Option<SessionIdentity>) -> Vec<Entry> {
    let undo = selected(records, source, true);
    let redo = selected(records, source, false);
    records
        .iter()
        .enumerate()
        .rev()
        .filter(|(_, row)| matching(row, source))
        .enumerate()
        .filter(|(rank, (index, _))| *rank < 50 || Some(*index) == undo || Some(*index) == redo)
        .map(|(_, (index, row))| {
            let mut entry = Entry::from(row);
            entry.can_undo = Some(index) == undo;
            entry.can_redo = Some(index) == redo;
            entry
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn actionable_cursor_survives_the_history_display_limit_and_pending_work_blocks_it() {
        let mut rows: Vec<Record> = (0..60)
            .map(|index| Record {
                id: index.to_string(),
                source: None,
                kind: "move".into(),
                original: "/a".into(),
                current: "/b".into(),
                created_at: index,
                steps: vec![Step {
                    from: "/a".into(),
                    to: "/b".into(),
                    identity: None,
                    retained: false,
                }],
                completed: usize::from(index == 0),
                pending: false,
                undoing: false,
                forgetting: false,
            })
            .collect();
        let entries = entries(&rows, &None);
        assert_eq!(entries.iter().find(|row| row.can_undo).unwrap().id, "0");
        assert_eq!(entries.iter().find(|row| row.can_redo).unwrap().id, "1");
        assert_eq!(entries.len(), 52);
        rows[59].pending = true;
        assert!(super::entries(&rows, &None)
            .iter()
            .all(|row| !row.can_undo && !row.can_redo));
    }
}
