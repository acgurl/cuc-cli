'use strict';

const zlib = require('node:zlib');

// 零依赖 QR Code 编码器（ISO/IEC 18004, Byte 模式, ECC Level L, Version 1-9）与终端渲染器。
// 主要用于在终端直接显示微信扫码登录二维码，并支持从 PNG 二维码图片解码模块矩阵。

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(function initGaloisField() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < ecCount - 1; j++) {
      rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
    }
    rem[ecCount - 1] = gfMul(gen[ecCount], factor);
  }
  return rem;
}

// Version 1-9, ECC Level L 参数表（所有版本均为等长 RS 块）
const VERSION_SPECS = [
  null,
  { version: 1, size: 21, dataCodewords: 19, ecPerBlock: 7, blocks: 1, align: [] },
  { version: 2, size: 25, dataCodewords: 34, ecPerBlock: 10, blocks: 1, align: [6, 18] },
  { version: 3, size: 29, dataCodewords: 55, ecPerBlock: 15, blocks: 1, align: [6, 22] },
  { version: 4, size: 33, dataCodewords: 80, ecPerBlock: 20, blocks: 1, align: [6, 26] },
  { version: 5, size: 37, dataCodewords: 108, ecPerBlock: 26, blocks: 1, align: [6, 30] },
  { version: 6, size: 41, dataCodewords: 136, ecPerBlock: 18, blocks: 2, align: [6, 34] },
  { version: 7, size: 45, dataCodewords: 156, ecPerBlock: 20, blocks: 2, align: [6, 22, 38] },
  { version: 8, size: 49, dataCodewords: 194, ecPerBlock: 24, blocks: 2, align: [6, 24, 42] },
  { version: 9, size: 53, dataCodewords: 232, ecPerBlock: 30, blocks: 2, align: [6, 26, 46] }
];

function selectVersion(byteLength) {
  // Byte 模式在 V1-V9 头部占 4 bit 模式 + 8 bit 长度 = 12 bit（至少需要 2 字节空间）
  for (let v = 1; v < VERSION_SPECS.length; v++) {
    const capacity = VERSION_SPECS[v].dataCodewords - 2;
    if (byteLength <= capacity) return VERSION_SPECS[v];
  }
  throw new Error('QR 编码内容过长（最多支持 230 字节）');
}

function buildCodewords(bytes, spec) {
  const bits = [];
  function pushBits(value, length) {
    for (let i = length - 1; i >= 0; i--) {
      bits.push((value >>> i) & 1);
    }
  }

  // 模式指示符：0100 (Byte)
  pushBits(0b0100, 4);
  // 字符计数（V1-V9 Byte 模式为 8 bit）
  pushBits(bytes.length, 8);
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }

  const totalDataBits = spec.dataCodewords * 8;
  const terminator = Math.min(4, totalDataBits - bits.length);
  pushBits(0, terminator);
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(spec.dataCodewords);
  let idx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    data[idx++] = b;
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (idx < spec.dataCodewords) {
    data[idx++] = padBytes[padIdx];
    padIdx ^= 1;
  }

  // 分块计算 RS 纠错码并交错输出
  const blockDataLen = spec.dataCodewords / spec.blocks;
  const dataBlocks = [];
  const ecBlocks = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = data.subarray(b * blockDataLen, (b + 1) * blockDataLen);
    dataBlocks.push(slice);
    ecBlocks.push(rsRemainder(slice, spec.ecPerBlock));
  }

  const out = [];
  for (let i = 0; i < blockDataLen; i++) {
    for (let b = 0; b < spec.blocks; b++) out.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (let b = 0; b < spec.blocks; b++) out.push(ecBlocks[b][i]);
  }
  return out;
}

function createMatrix(size) {
  const modules = new Array(size);
  const isFunction = new Array(size);
  for (let r = 0; r < size; r++) {
    modules[r] = new Uint8Array(size);
    isFunction[r] = new Uint8Array(size);
  }
  return { size: size, modules: modules, isFunction: isFunction };
}

function setFunc(grid, r, c, dark) {
  if (r < 0 || c < 0 || r >= grid.size || c >= grid.size) return;
  grid.modules[r][c] = dark ? 1 : 0;
  grid.isFunction[r][c] = 1;
}

function drawFinder(grid, top, left) {
  for (let dr = -1; dr <= 7; dr++) {
    for (let dc = -1; dc <= 7; dc++) {
      const r = top + dr;
      const c = left + dc;
      if (r < 0 || c < 0 || r >= grid.size || c >= grid.size) continue;
      const inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
      const border = dr === 0 || dr === 6 || dc === 0 || dc === 6;
      const center = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      setFunc(grid, r, c, inside && (border || center));
    }
  }
}

function drawAlignment(grid, centerR, centerC) {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const dist = Math.max(Math.abs(dr), Math.abs(dc));
      setFunc(grid, centerR + dr, centerC + dc, dist !== 1);
    }
  }
}

function drawFunctionPatterns(grid, spec) {
  const size = grid.size;
  // 定时图案
  for (let i = 0; i < size; i++) {
    setFunc(grid, 6, i, i % 2 === 0);
    setFunc(grid, i, 6, i % 2 === 0);
  }

  // 三个定位图案 + 分隔符
  drawFinder(grid, 0, 0);
  drawFinder(grid, 0, size - 7);
  drawFinder(grid, size - 7, 0);

  // 对齐图案
  const coords = spec.align;
  for (let i = 0; i < coords.length; i++) {
    for (let j = 0; j < coords.length; j++) {
      const r = coords[i];
      const c = coords[j];
      const nearTopLeft = r < 9 && c < 9;
      const nearTopRight = r < 9 && c >= size - 9;
      const nearBottomLeft = r >= size - 9 && c < 9;
      if (nearTopLeft || nearTopRight || nearBottomLeft) continue;
      drawAlignment(grid, r, c);
    }
  }

  // 保留格式信息区域
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(grid, 8, i, false);
      setFunc(grid, i, 8, false);
    }
  }
  for (let i = size - 8; i < size; i++) {
    setFunc(grid, 8, i, false);
    setFunc(grid, i, 8, false);
  }
  // 固定暗模块
  setFunc(grid, 4 * spec.version + 9, 8, true);

  // Version 7+ 保留版本信息区域并直接写入
  if (spec.version >= 7) {
    drawVersionBits(grid, spec.version);
  }
}

function bchVersionBits(version) {
  let rem = version;
  for (let i = 0; i < 12; i++) {
    rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  }
  return (version << 12) | rem;
}

function drawVersionBits(grid, version) {
  const bits = bchVersionBits(version);
  const size = grid.size;
  for (let i = 0; i < 18; i++) {
    const bit = ((bits >>> i) & 1) === 1;
    const a = size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    setFunc(grid, a, b, bit);
    setFunc(grid, b, a, bit);
  }
}

function bchFormatBits(ecBits, mask) {
  const data = (ecBits << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function drawFormatBits(grid, mask) {
  // ECC Level L 对应格式位 01；ISO/IEC 18004 Figure 25 规定 MSB (bit 14) 位于 (8,0) 与 (size-1,8)
  const bits = bchFormatBits(0b01, mask);
  const size = grid.size;
  const bit = function (pos) { return ((bits >>> pos) & 1) === 1; };

  // 副本 1（围绕左上定位图案）
  for (let i = 0; i <= 5; i++) setFunc(grid, 8, i, bit(14 - i));
  setFunc(grid, 8, 7, bit(8));
  setFunc(grid, 8, 8, bit(7));
  setFunc(grid, 7, 8, bit(6));
  for (let i = 0; i <= 5; i++) setFunc(grid, 5 - i, 8, bit(5 - i));

  // 副本 2（左下 + 右上）
  for (let i = 0; i < 7; i++) setFunc(grid, size - 1 - i, 8, bit(14 - i));
  for (let i = 0; i < 8; i++) setFunc(grid, 8, size - 8 + i, bit(7 - i));
  setFunc(grid, size - 8, 8, true);
}

function placeDataBits(grid, codewords) {
  const size = grid.size;
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      const r = upward ? (size - 1 - vert) : vert;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (grid.isFunction[r][c]) continue;
        let dark = 0;
        if (bitIndex < totalBits) {
          dark = (codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1;
          bitIndex++;
        }
        grid.modules[r][c] = dark;
      }
    }
    upward = !upward;
  }
}

function maskBit(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function applyMask(grid, mask) {
  const size = grid.size;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!grid.isFunction[r][c] && maskBit(mask, r, c)) {
        grid.modules[r][c] ^= 1;
      }
    }
  }
}

function penaltyScore(grid) {
  const size = grid.size;
  const m = grid.modules;
  let score = 0;

  // 规则 1：同行/同列连续 5 个及以上同色模块
  for (let r = 0; r < size; r++) {
    let runColor = m[r][0];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (m[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = m[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }
  for (let c = 0; c < size; c++) {
    let runColor = m[0][c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (m[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = m[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }

  // 规则 2：2x2 同色块
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = m[r][c];
      if (v === m[r][c + 1] && v === m[r + 1][c] && v === m[r + 1][c + 1]) {
        score += 3;
      }
    }
  }

  // 规则 3：类定位图案（1:1:3:1:1 两侧接 4 白）
  for (let r = 0; r < size; r++) {
    for (let c = 0; c <= size - 11; c++) {
      const a = m[r][c] === 1 && m[r][c + 1] === 0 && m[r][c + 2] === 1 && m[r][c + 3] === 1 && m[r][c + 4] === 1 && m[r][c + 5] === 0 && m[r][c + 6] === 1 && m[r][c + 7] === 0 && m[r][c + 8] === 0 && m[r][c + 9] === 0 && m[r][c + 10] === 0;
      const b = m[r][c] === 0 && m[r][c + 1] === 0 && m[r][c + 2] === 0 && m[r][c + 3] === 0 && m[r][c + 4] === 1 && m[r][c + 5] === 0 && m[r][c + 6] === 1 && m[r][c + 7] === 1 && m[r][c + 8] === 1 && m[r][c + 9] === 0 && m[r][c + 10] === 1;
      if (a || b) score += 40;
    }
  }
  for (let c = 0; c < size; c++) {
    for (let r = 0; r <= size - 11; r++) {
      const a = m[r][c] === 1 && m[r + 1][c] === 0 && m[r + 2][c] === 1 && m[r + 3][c] === 1 && m[r + 4][c] === 1 && m[r + 5][c] === 0 && m[r + 6][c] === 1 && m[r + 7][c] === 0 && m[r + 8][c] === 0 && m[r + 9][c] === 0 && m[r + 10][c] === 0;
      const b = m[r][c] === 0 && m[r + 1][c] === 0 && m[r + 2][c] === 0 && m[r + 3][c] === 0 && m[r + 4][c] === 1 && m[r + 5][c] === 0 && m[r + 6][c] === 1 && m[r + 7][c] === 1 && m[r + 8][c] === 1 && m[r + 9][c] === 0 && m[r + 10][c] === 1;
      if (a || b) score += 40;
    }
  }

  // 规则 4：暗模块比例偏离 50%
  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (m[r][c]) darkCount++;
    }
  }
  const total = size * size;
  const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total);
  score += k * 10;

  return score;
}

function encodeQr(text) {
  const bytes = Buffer.from(String(text || ''), 'utf8');
  const spec = selectVersion(bytes.length);
  const codewords = buildCodewords(bytes, spec);
  const grid = createMatrix(spec.size);

  drawFunctionPatterns(grid, spec);
  placeDataBits(grid, codewords);

  let bestMask = 0;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    applyMask(grid, mask);
    drawFormatBits(grid, mask);
    const score = penaltyScore(grid);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
    }
    applyMask(grid, mask);
  }

  applyMask(grid, bestMask);
  drawFormatBits(grid, bestMask);

  return {
    version: spec.version,
    size: spec.size,
    mask: bestMask,
    modules: grid.modules
  };
}

// 使用 Unicode 半块字符将每两行模块合并为一行终端字符，纵横比接近 1:1。
// 开启 ANSI 颜色时显式设置“黑字亮白底”（\x1b[30;107m），无论终端深浅主题都保证白底黑码。
function renderQrTerminal(textOrQr, options) {
  const opts = options || {};
  const qr = typeof textOrQr === 'string' ? encodeQr(textOrQr) : textOrQr;
  const quiet = opts.quietZone === undefined ? 2 : Math.max(0, Number(opts.quietZone) || 0);
  const useColor = opts.color !== undefined ? !!opts.color : true;
  const size = qr.size;
  const total = size + quiet * 2;

  function isDark(r, c) {
    const mr = r - quiet;
    const mc = c - quiet;
    if (mr < 0 || mc < 0 || mr >= size || mc >= size) return false;
    return qr.modules[mr][mc] === 1;
  }

  const lines = [];
  for (let r = 0; r < total; r += 2) {
    let line = '';
    for (let c = 0; c < total; c++) {
      const top = isDark(r, c);
      const bottom = r + 1 < total ? isDark(r + 1, c) : false;
      if (useColor) {
        // 前景=黑，背景=亮白：dark 画前景块，light 露白底
        if (top && bottom) line += '█';
        else if (top && !bottom) line += '▀';
        else if (!top && bottom) line += '▄';
        else line += ' ';
      } else {
        // 无颜色模式默认适配深色终端：用前景块画白底，空格留黑底
        if (!top && !bottom) line += '█';
        else if (!top && bottom) line += '▀';
        else if (top && !bottom) line += '▄';
        else line += ' ';
      }
    }
    lines.push(useColor ? ('\u001b[30;107m' + line + '\u001b[0m') : line);
  }
  return lines.join('\n');
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_CHANNELS = { 0: 1, 2: 3, 4: 2, 6: 4 };

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function unfilterPngScanlines(raw, width, height, bpp) {
  const stride = width * bpp;
  if (raw.length < height * (stride + 1)) return null;
  const pixels = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? pixels[dst + x - bpp] : 0;
      const b = y > 0 ? pixels[dst - stride + x] : 0;
      const c = (x >= bpp && y > 0) ? pixels[dst - stride + x - bpp] : 0;
      let val = raw[src + x];
      if (filter === 1) val = (val + a) & 0xff;
      else if (filter === 2) val = (val + b) & 0xff;
      else if (filter === 3) val = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (val + paethPredictor(a, b, c)) & 0xff;
      else if (filter !== 0) return null;
      pixels[dst + x] = val;
    }
  }
  return pixels;
}

function validateFinder(modules, top, left) {
  return modules[top][left] === 1 &&
    modules[top][left + 6] === 1 &&
    modules[top + 6][left] === 1 &&
    modules[top + 6][left + 6] === 1 &&
    modules[top + 3][left + 3] === 1 &&
    modules[top + 1][left + 1] === 0 &&
    modules[top + 5][left + 5] === 0;
}

function decodePngQrMatrix(buffer) {
  try {
    const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) return null;

    let offset = 8;
    let ihdr = null;
    const idatChunks = [];
    while (offset + 12 <= buf.length) {
      const len = buf.readUInt32BE(offset);
      const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
      if (offset + 12 + len > buf.length) return null;
      const data = buf.subarray(offset + 8, offset + 8 + len);
      if (type === 'IHDR') {
        if (len !== 13) return null;
        ihdr = {
          width: data.readUInt32BE(0),
          height: data.readUInt32BE(4),
          bitDepth: data[8],
          colorType: data[9],
          compression: data[10],
          filter: data[11],
          interlace: data[12]
        };
      } else if (type === 'IDAT') {
        idatChunks.push(data);
      } else if (type === 'IEND') {
        break;
      }
      offset += 12 + len;
    }

    if (!ihdr || !idatChunks.length) return null;
    const bpp = PNG_CHANNELS[ihdr.colorType];
    if (!bpp || ihdr.bitDepth !== 8 || ihdr.compression !== 0 || ihdr.filter !== 0 || ihdr.interlace !== 0) {
      return null;
    }
    if (ihdr.width <= 0 || ihdr.height <= 0 || ihdr.width > 4096 || ihdr.height > 4096) return null;

    const raw = zlib.inflateSync(Buffer.concat(idatChunks));
    const pixels = unfilterPngScanlines(raw, ihdr.width, ihdr.height, bpp);
    if (!pixels) return null;

    const stride = ihdr.width * bpp;
    const hasRgb = ihdr.colorType === 2 || ihdr.colorType === 6;
    const hasAlpha = ihdr.colorType === 4 || ihdr.colorType === 6;

    function isDark(x, y) {
      const p = y * stride + x * bpp;
      if (hasAlpha && pixels[p + bpp - 1] < 128) return false;
      if (hasRgb) return (pixels[p] + pixels[p + 1] + pixels[p + 2]) < 384;
      return pixels[p] < 128;
    }

    let minX = ihdr.width;
    let maxX = -1;
    let minY = ihdr.height;
    let maxY = -1;
    for (let y = 0; y < ihdr.height; y++) {
      for (let x = 0; x < ihdr.width; x++) {
        if (isDark(x, y)) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) return null;

    const bboxW = maxX - minX + 1;
    const bboxH = maxY - minY + 1;
    let run = 0;
    for (let x = minX; x <= maxX; x++) {
      if (isDark(x, minY)) run++;
      else break;
    }
    if (run < 7) return null;

    const moduleSize = run / 7;
    if (Math.abs(bboxW - bboxH) > Math.max(2, moduleSize)) return null;

    const rawN = Math.round(bboxW / moduleSize);
    let bestVersion = 0;
    let bestDiff = Infinity;
    for (let v = 1; v <= 40; v++) {
      const candidate = 4 * v + 17;
      const diff = Math.abs(rawN - candidate);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestVersion = v;
      }
    }
    if (!bestVersion || bestDiff > 1) return null;

    const size = 4 * bestVersion + 17;
    const modules = new Array(size);
    for (let r = 0; r < size; r++) {
      const row = new Uint8Array(size);
      const py = Math.min(maxY, minY + Math.floor((r + 0.5) * bboxH / size));
      for (let c = 0; c < size; c++) {
        const px = Math.min(maxX, minX + Math.floor((c + 0.5) * bboxW / size));
        row[c] = isDark(px, py) ? 1 : 0;
      }
      modules[r] = row;
    }

    if (
      !validateFinder(modules, 0, 0) ||
      !validateFinder(modules, 0, size - 7) ||
      !validateFinder(modules, size - 7, 0)
    ) {
      return null;
    }

    return { version: bestVersion, size: size, modules: modules };
  } catch (error) {
    return null;
  }
}

module.exports = {
  encodeQr,
  renderQrTerminal,
  decodePngQrMatrix,
  rsRemainder,
  bchFormatBits,
  bchVersionBits
};
