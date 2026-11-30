// Streaming baseline JPEG encoder (4:4:4). Rows are fed in bands and written out as
// they are encoded, so an A1 at 300 dpi never has to exist in memory as one image.
// Based on the public-domain JPEGEncoder by Andreas Ritter (as3) / jpeg-js.

const ZIGZAG = [
  0, 1, 5, 6, 14, 15, 27, 28, 2, 4, 7, 13, 16, 26, 29, 42, 3, 8, 12, 17, 25, 30, 41, 43, 9, 11, 18, 24, 31, 40, 44, 53, 10,
  19, 23, 32, 39, 45, 52, 54, 20, 22, 33, 38, 46, 51, 55, 60, 21, 34, 37, 47, 50, 56, 59, 61, 35, 36, 48, 49, 57, 58, 62, 63,
];
const DC_LUM_NR = [0, 0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_LUM_VAL = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AC_LUM_NR = [0, 0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
const AC_LUM_VAL = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32,
  0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16,
  0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45,
  0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
  0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94,
  0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6,
  0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8,
  0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];
const DC_CHR_NR = [0, 0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
const DC_CHR_VAL = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AC_CHR_NR = [0, 0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
const AC_CHR_VAL = [
  0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32, 0x81,
  0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34,
  0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44,
  0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68,
  0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92,
  0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4,
  0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6,
  0xd7, 0xd8, 0xd9, 0xda, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];
const YT = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80,
  62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98,
  112, 100, 103, 99,
];
const UVT = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
  99, 99,
];
const AASF = [1.0, 1.387039845, 1.306562965, 1.175875602, 1.0, 0.785694958, 0.5411961, 0.275899379];

type Code = [number, number];

function huffTable(nr: number[], vals: number[]): Code[] {
  const ht: Code[] = [];
  let code = 0;
  let pos = 0;
  for (let k = 1; k <= 16; k++) {
    for (let j = 1; j <= nr[k]; j++) {
      ht[vals[pos]] = [code, k];
      pos++;
      code++;
    }
    code *= 2;
  }
  return ht;
}

const CATEGORY = new Int32Array(65535);
const BITCODE: Code[] = new Array(65535);
(() => {
  let lo = 1;
  let hi = 2;
  for (let cat = 1; cat <= 15; cat++) {
    for (let nr = lo; nr < hi; nr++) {
      CATEGORY[32767 + nr] = cat;
      BITCODE[32767 + nr] = [nr, cat];
    }
    for (let nr = -(hi - 1); nr <= -lo; nr++) {
      CATEGORY[32767 + nr] = cat;
      BITCODE[32767 + nr] = [hi - 1 + nr, cat];
    }
    lo <<= 1;
    hi <<= 1;
  }
})();

const HT = {
  YDC: huffTable(DC_LUM_NR, DC_LUM_VAL),
  YAC: huffTable(AC_LUM_NR, AC_LUM_VAL),
  UVDC: huffTable(DC_CHR_NR, DC_CHR_VAL),
  UVAC: huffTable(AC_CHR_NR, AC_CHR_VAL),
};

export type Sink = (chunk: Uint8Array) => void | Promise<void>;

export interface JpegOptions {
  quality?: number; // 1..100
  dpi?: number;
  icc?: Uint8Array;
}

export class JpegStreamEncoder {
  private yTable = new Uint8Array(64);
  private uvTable = new Uint8Array(64);
  private fdY = new Float32Array(64);
  private fdUV = new Float32Array(64);
  private out = new Uint8Array(1 << 20);
  private outPos = 0;
  private byteNew = 0;
  private bytePos = 7;
  private dcY = 0;
  private dcU = 0;
  private dcV = 0;
  private pending: Uint8ClampedArray; // up to 8 rows of RGBA
  private pendingRows = 0;
  private rowsDone = 0;
  private YDU = new Float32Array(64);
  private UDU = new Float32Array(64);
  private VDU = new Float32Array(64);
  private DU = new Int32Array(64);
  private q = new Int32Array(64);

  constructor(readonly width: number, readonly height: number, private sink: Sink, private opts: JpegOptions = {}) {
    if (width > 65535 || height > 65535) throw new Error("JPEG is limited to 65535 px per side");
    this.pending = new Uint8ClampedArray(width * 8 * 4);
    this.initQuant(Math.max(1, Math.min(100, opts.quality ?? 95)));
  }

  private initQuant(quality: number) {
    const sf = quality < 50 ? Math.floor(5000 / quality) : Math.floor(200 - quality * 2);
    for (let i = 0; i < 64; i++) {
      this.yTable[ZIGZAG[i]] = Math.min(255, Math.max(1, Math.floor((YT[i] * sf + 50) / 100)));
      this.uvTable[ZIGZAG[i]] = Math.min(255, Math.max(1, Math.floor((UVT[i] * sf + 50) / 100)));
    }
    let k = 0;
    for (let r = 0; r < 8; r++)
      for (let c = 0; c < 8; c++) {
        this.fdY[k] = 1.0 / (this.yTable[ZIGZAG[k]] * AASF[r] * AASF[c] * 8.0);
        this.fdUV[k] = 1.0 / (this.uvTable[ZIGZAG[k]] * AASF[r] * AASF[c] * 8.0);
        k++;
      }
  }

  // ------------------------------------------------------------ byte output
  private async flushOut(force = false) {
    if (this.outPos > 0 && (force || this.outPos > this.out.length - 4096)) {
      const chunk = this.out.slice(0, this.outPos);
      this.outPos = 0;
      await this.sink(chunk);
    }
  }
  private byte(b: number) {
    if (this.outPos >= this.out.length) {
      const bigger = new Uint8Array(this.out.length * 2);
      bigger.set(this.out);
      this.out = bigger;
    }
    this.out[this.outPos++] = b;
  }
  private word(w: number) {
    this.byte((w >> 8) & 255);
    this.byte(w & 255);
  }
  private bits(code: Code) {
    const value = code[0];
    let posval = code[1] - 1;
    while (posval >= 0) {
      if (value & (1 << posval)) this.byteNew |= 1 << this.bytePos;
      posval--;
      this.bytePos--;
      if (this.bytePos < 0) {
        if (this.byteNew === 0xff) {
          this.byte(0xff);
          this.byte(0);
        } else this.byte(this.byteNew);
        this.bytePos = 7;
        this.byteNew = 0;
      }
    }
  }

  // ------------------------------------------------------------ headers
  async start() {
    const dpi = Math.round(this.opts.dpi ?? 300);
    this.word(0xffd8); // SOI
    // APP0 JFIF with density in dots per inch
    this.word(0xffe0);
    this.word(16);
    [0x4a, 0x46, 0x49, 0x46, 0].forEach((b) => this.byte(b));
    this.byte(1);
    this.byte(1);
    this.byte(1); // units: dpi
    this.word(dpi);
    this.word(dpi);
    this.byte(0);
    this.byte(0);
    // APP2 ICC profile (single segment)
    const icc = this.opts.icc;
    if (icc && icc.length < 65000) {
      this.word(0xffe2);
      this.word(2 + 12 + 2 + icc.length);
      "ICC_PROFILE".split("").forEach((c) => this.byte(c.charCodeAt(0)));
      this.byte(0);
      this.byte(1);
      this.byte(1);
      for (const b of icc) this.byte(b);
    }
    // DQT
    this.word(0xffdb);
    this.word(132);
    this.byte(0);
    for (let i = 0; i < 64; i++) this.byte(this.yTable[i]);
    this.byte(1);
    for (let i = 0; i < 64; i++) this.byte(this.uvTable[i]);
    // SOF0
    this.word(0xffc0);
    this.word(17);
    this.byte(8);
    this.word(this.height);
    this.word(this.width);
    this.byte(3);
    this.byte(1); this.byte(0x11); this.byte(0);
    this.byte(2); this.byte(0x11); this.byte(1);
    this.byte(3); this.byte(0x11); this.byte(1);
    // DHT
    this.word(0xffc4);
    this.word(0x01a2);
    const table = (cls: number, nr: number[], vals: number[]) => {
      this.byte(cls);
      for (let i = 1; i <= 16; i++) this.byte(nr[i]);
      for (const v of vals) this.byte(v);
    };
    table(0x00, DC_LUM_NR, DC_LUM_VAL);
    table(0x10, AC_LUM_NR, AC_LUM_VAL);
    table(0x01, DC_CHR_NR, DC_CHR_VAL);
    table(0x11, AC_CHR_NR, AC_CHR_VAL);
    // SOS
    this.word(0xffda);
    this.word(12);
    this.byte(3);
    this.byte(1); this.byte(0);
    this.byte(2); this.byte(0x11);
    this.byte(3); this.byte(0x11);
    this.byte(0); this.byte(0x3f); this.byte(0);
    await this.flushOut(true);
  }

  // ------------------------------------------------------------ DCT
  private fdct(data: Float32Array, fdtbl: Float32Array): Int32Array {
    let off = 0;
    for (let i = 0; i < 8; i++) {
      const d0 = data[off], d1 = data[off + 1], d2 = data[off + 2], d3 = data[off + 3];
      const d4 = data[off + 4], d5 = data[off + 5], d6 = data[off + 6], d7 = data[off + 7];
      const t0 = d0 + d7, t7 = d0 - d7, t1 = d1 + d6, t6 = d1 - d6;
      const t2 = d2 + d5, t5 = d2 - d5, t3 = d3 + d4, t4 = d3 - d4;
      let t10 = t0 + t3;
      const t13 = t0 - t3;
      let t11 = t1 + t2;
      let t12 = t1 - t2;
      data[off] = t10 + t11;
      data[off + 4] = t10 - t11;
      const z1 = (t12 + t13) * 0.707106781;
      data[off + 2] = t13 + z1;
      data[off + 6] = t13 - z1;
      t10 = t4 + t5;
      t11 = t5 + t6;
      t12 = t6 + t7;
      const z5 = (t10 - t12) * 0.382683433;
      const z2 = 0.5411961 * t10 + z5;
      const z4 = 1.306562965 * t12 + z5;
      const z3 = t11 * 0.707106781;
      const z11 = t7 + z3;
      const z13 = t7 - z3;
      data[off + 5] = z13 + z2;
      data[off + 3] = z13 - z2;
      data[off + 1] = z11 + z4;
      data[off + 7] = z11 - z4;
      off += 8;
    }
    off = 0;
    for (let i = 0; i < 8; i++) {
      const d0 = data[off], d1 = data[off + 8], d2 = data[off + 16], d3 = data[off + 24];
      const d4 = data[off + 32], d5 = data[off + 40], d6 = data[off + 48], d7 = data[off + 56];
      const t0 = d0 + d7, t7 = d0 - d7, t1 = d1 + d6, t6 = d1 - d6;
      const t2 = d2 + d5, t5 = d2 - d5, t3 = d3 + d4, t4 = d3 - d4;
      let t10 = t0 + t3;
      const t13 = t0 - t3;
      let t11 = t1 + t2;
      let t12 = t1 - t2;
      data[off] = t10 + t11;
      data[off + 32] = t10 - t11;
      const z1 = (t12 + t13) * 0.707106781;
      data[off + 16] = t13 + z1;
      data[off + 48] = t13 - z1;
      t10 = t4 + t5;
      t11 = t5 + t6;
      t12 = t6 + t7;
      const z5 = (t10 - t12) * 0.382683433;
      const z2 = 0.5411961 * t10 + z5;
      const z4 = 1.306562965 * t12 + z5;
      const z3 = t11 * 0.707106781;
      const z11 = t7 + z3;
      const z13 = t7 - z3;
      data[off + 40] = z13 + z2;
      data[off + 24] = z13 - z2;
      data[off + 8] = z11 + z4;
      data[off + 56] = z11 - z4;
      off++;
    }
    const q = this.q;
    for (let i = 0; i < 64; i++) {
      const v = data[i] * fdtbl[i];
      q[i] = v > 0 ? (v + 0.5) | 0 : (v - 0.5) | 0;
    }
    return q;
  }

  private du(CDU: Float32Array, fdtbl: Float32Array, DC: number, HTDC: Code[], HTAC: Code[]): number {
    const EOB = HTAC[0x00];
    const M16 = HTAC[0xf0];
    const q = this.fdct(CDU, fdtbl);
    const DU = this.DU;
    for (let j = 0; j < 64; j++) DU[ZIGZAG[j]] = q[j];
    const diff = DU[0] - DC;
    DC = DU[0];
    if (diff === 0) this.bits(HTDC[0]);
    else {
      const pos = 32767 + diff;
      this.bits(HTDC[CATEGORY[pos]]);
      this.bits(BITCODE[pos]);
    }
    let end0 = 63;
    while (end0 > 0 && DU[end0] === 0) end0--;
    if (end0 === 0) {
      this.bits(EOB);
      return DC;
    }
    let i = 1;
    while (i <= end0) {
      const start = i;
      while (DU[i] === 0 && i <= end0) i++;
      let nz = i - start;
      if (nz >= 16) {
        const lng = nz >> 4;
        for (let m = 1; m <= lng; m++) this.bits(M16);
        nz &= 0xf;
      }
      const pos = 32767 + DU[i];
      this.bits(HTAC[(nz << 4) + CATEGORY[pos]]);
      this.bits(BITCODE[pos]);
      i++;
    }
    if (end0 !== 63) this.bits(EOB);
    return DC;
  }

  private encodeStripe(rgba: Uint8ClampedArray) {
    const w = this.width;
    const { YDU, UDU, VDU } = this;
    for (let x = 0; x < w; x += 8) {
      for (let pos = 0; pos < 64; pos++) {
        const row = pos >> 3;
        const col = Math.min(x + (pos & 7), w - 1);
        const p = (row * w + col) * 4;
        const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
        YDU[pos] = 0.299 * r + 0.587 * g + 0.114 * b - 128;
        UDU[pos] = -0.16874 * r - 0.33126 * g + 0.5 * b;
        VDU[pos] = 0.5 * r - 0.41869 * g - 0.08131 * b;
      }
      this.dcY = this.du(YDU, this.fdY, this.dcY, HT.YDC, HT.YAC);
      this.dcU = this.du(UDU, this.fdUV, this.dcU, HT.UVDC, HT.UVAC);
      this.dcV = this.du(VDU, this.fdUV, this.dcV, HT.UVDC, HT.UVAC);
    }
  }

  /** Add `rows` rows of RGBA pixels (width = this.width). */
  async addRows(rgba: Uint8ClampedArray, rows: number) {
    const rowBytes = this.width * 4;
    let r = 0;
    while (r < rows && this.rowsDone < this.height) {
      const take = Math.min(8 - this.pendingRows, rows - r, this.height - this.rowsDone);
      this.pending.set(rgba.subarray(r * rowBytes, (r + take) * rowBytes), this.pendingRows * rowBytes);
      this.pendingRows += take;
      this.rowsDone += take;
      r += take;
      if (this.pendingRows === 8 || this.rowsDone === this.height) {
        // pad an incomplete last stripe by repeating its last row
        for (let k = this.pendingRows; k < 8; k++)
          this.pending.copyWithin(k * rowBytes, (this.pendingRows - 1) * rowBytes, this.pendingRows * rowBytes);
        this.encodeStripe(this.pending);
        this.pendingRows = 0;
        await this.flushOut();
      }
    }
  }

  async finish() {
    if (this.bytePos >= 0) this.bits([(1 << (this.bytePos + 1)) - 1, this.bytePos + 1]);
    this.word(0xffd9);
    await this.flushOut(true);
  }
}
