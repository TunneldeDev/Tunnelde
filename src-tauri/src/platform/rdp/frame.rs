//! Retain the latest framebuffer. Slow or hidden views can skip notifications
//! without losing updates. A missed delivery forces a full repaint.
use super::{AppError, AppResult, FRAME_FAILED, MAX_FRAME_PIXELS};
use ironrdp_client::rdp::DesktopUpdate;
use ironrdp_pdu::geometry::InclusiveRectangle;

#[derive(Default)]
pub(super) struct Frame {
    pixels: Vec<u8>,
    width: u16,
    height: u16,
    dirty: Option<InclusiveRectangle>,
    delivered: Option<u64>,
}

impl Frame {
    pub(super) fn apply(&mut self, update: DesktopUpdate) -> AppResult<()> {
        let (pixels, width, height, r) = update.into_parts();
        let (w, h) = (width.get(), height.get());
        let count = usize::from(w) * usize::from(h);
        if count > MAX_FRAME_PIXELS {
            return Err(AppError::validation(FRAME_FAILED));
        }
        if (w, h) != (self.width, self.height) {
            *self = Self {
                width: w,
                height: h,
                pixels: vec![0; count * 4],
                ..Self::default()
            };
        }
        // DesktopUpdate validates the inclusive bounds and packed row count.
        let stride = usize::from(r.right - r.left + 1);
        for (y, row) in (r.top..=r.bottom).zip(pixels.chunks_exact(stride)) {
            let start = self.offset(r.left, y);
            for (dst, word) in self.pixels[start..start + stride * 4]
                .as_chunks_mut::<4>()
                .0
                .iter_mut()
                .zip(row)
            {
                let [_, red, green, blue] = word.to_be_bytes();
                dst.copy_from_slice(&[red, green, blue, 255]);
            }
        }
        self.dirty = Some(match self.dirty.take() {
            None => r,
            Some(prev) => InclusiveRectangle {
                left: prev.left.min(r.left),
                top: prev.top.min(r.top),
                right: prev.right.max(r.right),
                bottom: prev.bottom.max(r.bottom),
            },
        });
        Ok(())
    }

    fn offset(&self, x: u16, y: u16) -> usize {
        (usize::from(y) * usize::from(self.width) + usize::from(x)) * 4
    }

    /// Little endian revision (u64), six u16 geometry fields, then packed RGBA.
    pub(super) fn packet(&mut self, after: u64, revision: u64) -> Vec<u8> {
        if self.width == 0 || self.height == 0 || after == revision {
            return Vec::new();
        }
        let r = self
            .dirty
            .take()
            .filter(|_| self.delivered == Some(after))
            .unwrap_or(InclusiveRectangle {
                left: 0,
                top: 0,
                right: self.width - 1,
                bottom: self.height - 1,
            });
        let w = r.right - r.left + 1;
        let h = r.bottom - r.top + 1;
        let mut result = Vec::with_capacity(20 + usize::from(w) * usize::from(h) * 4);
        result.extend_from_slice(&revision.to_le_bytes());
        for value in [self.width, self.height, r.left, r.top, w, h] {
            result.extend_from_slice(&value.to_le_bytes());
        }
        for y in r.top..=r.bottom {
            let start = self.offset(r.left, y);
            result.extend_from_slice(&self.pixels[start..start + usize::from(w) * 4]);
        }
        self.delivered = Some(revision);
        result
    }

    pub(super) fn size(&self) -> (u16, u16) {
        (self.width, self.height)
    }

    pub(super) fn contains(&self, x: u16, y: u16) -> bool {
        x < self.width && y < self.height
    }
}
