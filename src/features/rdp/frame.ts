/** Native packets contain a revision, desktop/region geometry and packed RGBA. */
export function paintFrame(canvas: HTMLCanvasElement, packet: Uint8Array): number | null {
  if (packet.byteLength < 20) return null;
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  const revision = Number(view.getBigUint64(0, true));
  const width = view.getUint16(8, true);
  const height = view.getUint16(10, true);
  const left = view.getUint16(12, true);
  const top = view.getUint16(14, true);
  const regionWidth = view.getUint16(16, true);
  const regionHeight = view.getUint16(18, true);
  if (
    !Number.isSafeInteger(revision) ||
    !width ||
    !height ||
    width * height > 16 * 1024 * 1024 ||
    !regionWidth ||
    !regionHeight ||
    left + regionWidth > width ||
    top + regionHeight > height ||
    packet.byteLength !== 20 + regionWidth * regionHeight * 4
  )
    return null;
  const context = canvas.getContext("2d");
  if (!context) return null;
  if (canvas.width !== width || canvas.height !== height) {
    // A newly allocated canvas needs every pixel, including unchanged background.
    if (left || top || width !== regionWidth || height !== regionHeight) return null;
    canvas.width = width;
    canvas.height = height;
  }
  const pixels = new Uint8ClampedArray(packet.subarray(20));
  context.putImageData(new ImageData(pixels, regionWidth, regionHeight), left, top);
  return revision;
}

export function remotePoint(
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
  clamp = false,
): { x: number; y: number } | null {
  const bounds = canvas.getBoundingClientRect();
  if (!canvas.width || !canvas.height || !bounds.width || !bounds.height) return null;
  const scale = Math.min(bounds.width / canvas.width, bounds.height / canvas.height);
  const left = bounds.left + (bounds.width - canvas.width * scale) / 2;
  const top = bounds.top + (bounds.height - canvas.height * scale) / 2;
  let x = Math.floor((clientX - left) / scale);
  let y = Math.floor((clientY - top) / scale);
  if (clamp) {
    x = Math.max(0, Math.min(canvas.width - 1, x));
    y = Math.max(0, Math.min(canvas.height - 1, y));
  }
  return x >= 0 && y >= 0 && x < canvas.width && y < canvas.height ? { x, y } : null;
}

export function resizedDimension(value: number, minimum: number, maximum: number): number {
  const bounded = Math.max(minimum, Math.min(maximum, Math.round(value)));
  return bounded - (bounded % 2);
}
