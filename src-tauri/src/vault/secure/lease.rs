use super::*;
use std::sync::{OnceLock, Weak};

static APPLICATION: OnceLock<Weak<Engine>> = OnceLock::new();

#[derive(Clone, Debug)]
pub(crate) struct Lease {
    engine: Weak<Engine>,
    generation: u64,
}

pub(crate) fn install(engine: &Arc<Engine>) {
    let _ = APPLICATION.set(Arc::downgrade(engine));
}

impl Lease {
    pub(crate) fn capture() -> Option<Self> {
        let engine = APPLICATION.get()?.upgrade()?;
        Some(Self {
            generation: engine.generation.load(Ordering::SeqCst),
            engine: Arc::downgrade(&engine),
        })
    }
    pub(crate) fn generation(&self) -> u64 {
        self.generation
    }

    pub(crate) fn check(&self) -> AppResult<()> {
        self.engine
            .upgrade()
            .ok_or_else(invalid)?
            .verify(self.generation)
    }
}
