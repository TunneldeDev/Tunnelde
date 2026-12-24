import { beforeEach, describe, expect, it, vi } from "vitest";
import { paintFrame, remotePoint } from "@/features/rdp/frame";

function packet(width: number, height: number, region = [0, 0, width, height]) {
  const [left, top, regionWidth, regionHeight] = region;
  const bytes = new Uint8Array(20 + regionWidth! * regionHeight! * 4);
  const view = new DataView(bytes.buffer);
  view.setBigUint64(0, 7n, true);
  [width, height, left!, top!, regionWidth!, regionHeight!].forEach((value, index) =>
    view.setUint16(8 + index * 2, value, true),
  );
  bytes.fill(255, 20);
  return bytes;
}

beforeEach(() => {
  vi.stubGlobal(
    "ImageData",
    class {
      constructor(
        public data: Uint8ClampedArray,
        public width: number,
        public height: number,
      ) {}
    },
  );
});

describe("RDP framebuffer", () => {
  it("draws full and dirty RGBA frames and rejects partial first frames", () => {
    const canvas = document.createElement("canvas");
    const putImageData = vi.fn();
    vi.spyOn(canvas, "getContext").mockReturnValue({
      putImageData,
    } as unknown as CanvasRenderingContext2D);
    expect(paintFrame(canvas, packet(4, 2, [1, 0, 1, 1]))).toBeNull();
    expect(paintFrame(canvas, packet(4, 2))).toBe(7);
    expect([canvas.width, canvas.height]).toEqual([4, 2]);
    expect(paintFrame(canvas, packet(4, 2, [1, 0, 1, 1]))).toBe(7);
    expect(putImageData).toHaveBeenLastCalledWith(
      expect.objectContaining({ width: 1, height: 1 }),
      1,
      0,
    );
    expect(paintFrame(canvas, packet(4, 2, [4, 0, 1, 1]))).toBeNull();
    expect(paintFrame(canvas, new Uint8Array(19))).toBeNull();
    expect(paintFrame(canvas, packet(4, 2).subarray(0, 22))).toBeNull();
  });

  it("maps contained desktop pixels and clamps a drag released beyond the canvas", () => {
    const canvas = document.createElement("canvas");
    canvas.width = 100;
    canvas.height = 100;
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 300, 200));
    expect(remotePoint(canvas, 160, 120)).toEqual({ x: 50, y: 50 });
    expect(remotePoint(canvas, 11, 120)).toBeNull();
    expect(remotePoint(canvas, -50, 500, true)).toEqual({ x: 0, y: 99 });
  });
});
