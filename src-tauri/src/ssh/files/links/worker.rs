use super::*;
use std::collections::HashSet;

pub(in crate::ssh::files) async fn run(
    app: &AppHandle,
    from: &Endpoint,
    to: &Endpoint,
    id: &str,
    name: &str,
    cancel: &Arc<AtomicBool>,
    mut options: TransferOptions,
) -> Outcome {
    if options.resuming {
        if let Err(error) = journal::restart(app, id) {
            return Outcome::Failed(0, error);
        }
    }
    loop {
        let outcome =
            crate::ssh::files::transfer::run(app, from, to, id, name, cancel, options).await;
        let waiting = matches!(&outcome, Outcome::Failed(_, error) if error.to_string() == WAITING || error.to_string() == "sftp.linkBatchWaiting");
        if !waiting {
            if !matches!(&outcome, Outcome::Cancelled(_)) {
                let _ = journal::finish(app, id, matches!(&outcome, Outcome::Failed(_, _)));
            }
            return outcome;
        }
        phase(app, id, "waitingForChoice");
        let _ = app.emit("sftp://link-choice", ());
        let waiting = async {
            loop {
                transfer_ownership::authorize_task(app, id)?;
                if pending(app, id)?.is_none() && journal::batch_ready(app, id)? {
                    break;
                }
                // A question can be answered before all batch members finish
                // scanning. Let its worker continue preparation immediately.
                if pending(app, id)?.is_none() && context(app, id)?.prompt == "duringCopy" {
                    break;
                }
                if pending(app, id)?.is_none()
                    && !matches!(&outcome, Outcome::Failed(_, e) if e.to_string() == "sftp.linkBatchWaiting")
                {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            }
            Ok(())
        };
        if let Err(error) = interruptible(Some(cancel), waiting).await {
            return Outcome::from_result(
                Err(error),
                match outcome {
                    Outcome::Failed(n, _) => n,
                    _ => 0,
                },
                cancel,
            );
        }
        if let Err(error) = app.state::<AppState>().transfers.continue_after_choice(id) {
            return Outcome::Failed(0, error);
        }
        options = TransferOptions {
            remove_source: durable::Journal::get(app, id)
                .map(|r| r.remove_source)
                .unwrap_or(false),
            overwrite: durable::Journal::get(app, id)
                .map(|r| r.overwrite)
                .unwrap_or(false),
            durable: true,
            resuming: journal::started(app, id, false).unwrap_or(false),
        };
    }
}

/// One iterative walker also handles followed links. Preserve/skip add no
/// payload bytes. Ancestor tracking detects cycles without rejecting aliases.
pub(in crate::ssh::files) async fn measure(
    app: &AppHandle,
    id: &str,
    root: &Endpoint,
    sftp: Option<&SftpSession>,
    cancel: &AtomicBool,
) -> AppResult<u64> {
    let before = context(app, id)?.prompt == "beforeCopy";
    // Keep the existing bounded metadata pipeline for ordinary directory trees.
    // Only a tree containing links needs the decision-aware traversal.
    match scan::measure(
        root,
        sftp,
        segments::config(&app.state::<AppState>().settings()).max_concurrent_reads,
    )
    .await
    {
        Ok(total) => {
            if before && !journal::ready(app, id)? {
                return Err(AppError::validation("sftp.linkBatchWaiting"));
            }
            return Ok(total);
        }
        Err(error) if error.to_string() == "sftp.symlinkUnsupported" => {}
        Err(error) => return Err(error),
    }
    let concurrency = segments::config(&app.state::<AppState>().settings()).max_concurrent_reads;
    let total = scan::walk(
        (root.clone(), Vec::<String>::new()),
        concurrency,
        |(mut endpoint, ancestors)| async move {
            if cancel.load(Ordering::SeqCst) {
                return Err(AppError::Ssh(CANCELLED.into()));
            }
            let mut visit = scan::Visit {
                bytes: 0,
                children: Vec::new(),
            };
            let metadata = match inspect_source(&endpoint, sftp).await {
                Ok(metadata) => metadata,
                Err(error) if error.to_string() == "sftp.symlinkUnsupported" => {
                    if !before {
                        return Ok(visit);
                    }
                    let link = read_link(&endpoint, sftp)
                        .await?
                        .ok_or_else(|| AppError::validation("sftp.resumeSourceChanged"))?;
                    let Some(resolved) = resolve(app, id, &endpoint, sftp, &link).await? else {
                        return Ok(visit);
                    };
                    let identity = canonical(&resolved, sftp).await?;
                    let mut cycle = ancestors.len() >= 128;
                    for ancestor in &ancestors {
                        if canonical(&root.child(ancestor.clone()), sftp).await? == identity {
                            cycle = true;
                            break;
                        }
                    }
                    if cycle {
                        return Err(request(
                            app,
                            id,
                            &link,
                            Some("sftp.linkCycle".into()),
                            vec![Action::Follow],
                        )?);
                    }
                    if let Err(error) =
                        super::guards::follow_destination(app, id, &resolved, sftp).await
                    {
                        return Err(request(
                            app,
                            id,
                            &link,
                            Some(error.to_string()),
                            vec![Action::Follow],
                        )?);
                    }
                    endpoint = resolved;
                    inspect_source(&endpoint, sftp).await?
                }
                Err(error) => return Err(error),
            };
            match metadata {
                SourceMetadata::File(bytes, _) => visit.bytes = bytes,
                SourceMetadata::Directory => {
                    let identity = canonical(&endpoint, sftp).await?;
                    if ancestors.contains(&identity) {
                        return Err(AppError::validation("sftp.linkCycle"));
                    }
                    let mut ancestors = ancestors;
                    ancestors.push(identity);
                    let mut names = HashSet::new();
                    for path in children(&endpoint, sftp).await? {
                        if !names.insert(path.clone()) {
                            return Err(AppError::validation("sftp.resumeSourceChanged"));
                        }
                        visit
                            .children
                            .push((endpoint.child(path), ancestors.clone()));
                    }
                }
            }
            Ok(visit)
        },
    )
    .await?;
    if before && !journal::ready(app, id)? {
        return Err(AppError::validation("sftp.linkBatchWaiting"));
    }
    Ok(total)
}

#[allow(clippy::too_many_arguments)]
pub(in crate::ssh::files) async fn copy(
    from: &Endpoint,
    to: &Endpoint,
    from_sftp: Option<&SftpSession>,
    to_sftp: Option<&SftpSession>,
    meter: &mut Meter<'_>,
    cancel: &Arc<AtomicBool>,
    overwrite: bool,
    durable_id: Option<&str>,
    resuming: bool,
    link: Link,
) -> AppResult<()> {
    match resolve(meter.app, meter.id, from, from_sftp, &link).await? {
        Some(resolved) => {
            let identity = canonical(&resolved, from_sftp).await?;
            let mut cycle = meter.ancestors.len() >= 128;
            for ancestor in &meter.ancestors {
                if canonical(&from.child(ancestor.clone()), from_sftp).await? == identity {
                    cycle = true;
                    break;
                }
            }
            if cycle {
                return Err(request(
                    meter.app,
                    meter.id,
                    &link,
                    Some("sftp.linkCycle".into()),
                    vec![Action::Follow],
                )?);
            }
            if let Err(error) =
                super::guards::follow_destination(meter.app, meter.id, &resolved, from_sftp).await
            {
                return Err(request(
                    meter.app,
                    meter.id,
                    &link,
                    Some(error.to_string()),
                    vec![Action::Follow],
                )?);
            }
            meter.followed.push((from.clone(), link.clone()));
            Box::pin(copy_entry(
                &resolved, to, from_sftp, to_sftp, meter, cancel, overwrite, durable_id, resuming,
            ))
            .await?;
            if read_link(from, from_sftp).await?.is_none_or(|current| {
                current.target != link.target || current.resolved != link.resolved
            }) {
                return Err(AppError::validation("sftp.resumeSourceChanged"));
            }
            meter.followed.pop();
            Ok(())
        }
        None if selected(meter.app, meter.id, &link)? == Some(Action::Skip) => {
            journal::write_skip(meter.app, meter.id, &link.path)?;
            Ok(())
        }
        None => {
            super::publication::copy(from, to, from_sftp, to_sftp, meter, cancel, overwrite, link)
                .await
        }
    }
}
