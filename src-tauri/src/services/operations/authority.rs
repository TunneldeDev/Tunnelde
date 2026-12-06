//! Private synchronous publication authority carried with an actual effect.
//! Never serialized or inherited by unrelated spawned tasks. Slow OS/network
//! work checks before admission; only short final transactions run under it.
use crate::error::AppResult;

pub(crate) trait Authority: Send + Sync {
    fn with_current(&self, effect: &mut dyn FnMut() -> AppResult<()>) -> AppResult<()>;
}

#[cfg(test)]
mod tests;
