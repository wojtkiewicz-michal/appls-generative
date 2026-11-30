// Streaming PNG writer (8-bit RGB) using the browser's native deflate.
import type { Sink } from "./jpeg";

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(parts: Uint8Array[]): number {
  let c = 0xffffffff;
  for (const p of parts) for (let i = 0; i < p.length; i++) c = CRC_TABLE[(c ^ p[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  const t = new TextEncoder().encode(type);
  out.set(t, 4);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32([t, data]));
  return out;
}

async function zlib(data: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream("deflate");
  const res = new Response(new Blob([data as BlobPart]).stream().pipeThrough(cs));
  return new Uint8Array(await res.arrayBuffer());
}

export interface PngOptions {
  dpi?: number;
  icc?: Uint8Array;
}

export class PngStreamEncoder {
  private writer!: WritableStreamDefaultWriter<Uint8Array>;
  private reading!: Promise<void>;
  private prev: Uint8Array;
  private row: Uint8Array;

  constructor(readonly width: number, readonly height: number, private sink: Sink, private opts: PngOptions = {}) {
    this.prev = new Uint8Array(width * 3);
    this.row = new Uint8Array(1 + width * 3);
  }

  async start() {
    await this.sink(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
    const ihdr = new Uint8Array(13);
    const dv = new DataView(ihdr.buffer);
    dv.setUint32(0, this.width);
    dv.setUint32(4, this.height);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 2; // RGB
    await this.sink(chunk("IHDR", ihdr));
    if (this.opts.icc) {
      const name = new TextEncoder().encode("sRGB");
      const z = await zlib(this.opts.icc);
      const d = new Uint8Array(name.length + 2 + z.length);
      d.set(name, 0);
      d[name.length] = 0;
      d[name.length + 1] = 0; // compression method
      d.set(z, name.length + 2);
      await this.sink(chunk("iCCP", d));
    }
    const ppm = Math.round((this.opts.dpi ?? 300) / 0.0254);
    const phys = new Uint8Array(9);
    const pv = new DataView(phys.buffer);
    pv.setUint32(0, ppm);
    pv.setUint32(4, ppm);
    phys[8] = 1;
    await this.sink(chunk("pHYs", phys));

    const cs = new CompressionStream("deflate");
    this.writer = cs.writable.getWriter() as WritableStreamDefaultWriter<Uint8Array>;
    const reader = cs.readable.getReader();
    this.reading = (async () => {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value && value.length) await this.sink(chunk("IDAT", value));
      }
    })();
  }

  /** Add rows of RGBA pixels. Uses the PNG "Up" filter, which suits line art. */
  async addRows(rgba: Uint8ClampedArray, rows: number) {
    const w = this.width;
    const block = new Uint8Array(rows * (1 + w * 3));
    for (let y = 0; y < rows; y++) {
      const r = this.row;
      r[0] = 2; // Up filter
      for (let x = 0; x < w; x++) {
        const s = (y * w + x) * 4;
        for (let c = 0; c < 3; c++) {
          const v = rgba[s + c];
          r[1 + x * 3 + c] = (v - this.prev[x * 3 + c]) & 255;
          this.prev[x * 3 + c] = v;
        }
      }
      block.set(r, y * (1 + w * 3));
    }
    await this.writer.write(block);
  }

  async finish() {
    await this.writer.close();
    await this.reading;
    await this.sink(chunk("IEND", new Uint8Array(0)));
  }
}
