'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');

let colorEnabled = !!process.stdout.isTTY && !process.env.NO_COLOR;
const outputStorage = new AsyncLocalStorage();

function runWithOutput(sink, fn) {
  return outputStorage.run(sink, fn);
}

function writeStdout(text) {
  const sink = outputStorage.getStore();
  if (sink && typeof sink.writeStdout === 'function') {
    sink.writeStdout(text);
    return;
  }
  process.stdout.write(text);
}

function writeStderr(text) {
  const sink = outputStorage.getStore();
  if (sink && typeof sink.writeStderr === 'function') {
    sink.writeStderr(text);
    return;
  }
  process.stderr.write(text);
}

function setColor(enabled) {
  colorEnabled = !!enabled;
}

function isColorEnabled() {
  const sink = outputStorage.getStore();
  if (sink && sink.color !== undefined) return !!sink.color;
  return colorEnabled;
}

function ansi(code, text) {
  return isColorEnabled() ? '\u001b[' + code + 'm' + text + '\u001b[0m' : text;
}

const bold = function (text) { return ansi('1', text); };
const dim = function (text) { return ansi('2', text); };
const red = function (text) { return ansi('31', text); };
const green = function (text) { return ansi('32', text); };
const yellow = function (text) { return ansi('33', text); };
const cyan = function (text) { return ansi('36', text); };

function charWidth(cp) {
  if (cp >= 0x1100 && (
    cp <= 0x115f ||
    cp === 0x2329 || cp === 0x232a ||
    (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1f64f) ||
    (cp >= 0x1f900 && cp <= 0x1f9ff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  )) return 2;
  return 1;
}

function displayWidth(text) {
  let width = 0;
  for (const char of String(text === undefined || text === null ? '' : text)) {
    width += charWidth(char.codePointAt(0));
  }
  return width;
}

function pad(text, width, align) {
  const value = String(text === undefined || text === null ? '' : text);
  const gap = width - displayWidth(value);
  if (gap <= 0) return value;
  if (align === 'right') return ' '.repeat(gap) + value;
  return value + ' '.repeat(gap);
}

function truncate(text, width) {
  const value = String(text === undefined || text === null ? '' : text);
  if (displayWidth(value) <= width) return value;
  let out = '';
  let used = 0;
  for (const char of value) {
    const w = charWidth(char.codePointAt(0));
    if (used + w > width - 1) break;
    out += char;
    used += w;
  }
  return out + '…';
}

function renderTable(headers, rows, options) {
  const opts = options || {};
  const aligns = opts.aligns || [];
  const widths = headers.map(function (header, column) {
    let max = displayWidth(header);
    for (let i = 0; i < rows.length; i++) {
      max = Math.max(max, displayWidth(rows[i][column]));
    }
    return Math.min(max, opts.maxWidth || 60);
  });
  const lines = [];
  lines.push(headers.map(function (header, column) {
    return cyan(pad(header, widths[column], aligns[column]));
  }).join('  '));
  for (let i = 0; i < rows.length; i++) {
    lines.push(rows[i].map(function (cell, column) {
      return pad(truncate(cell, widths[column]), widths[column], aligns[column]);
    }).join('  '));
  }
  return lines.join('\n');
}

function printTable(headers, rows, options) {
  if (!rows.length) {
    writeStdout(dim('（无数据）') + '\n');
    return;
  }
  writeStdout(renderTable(headers, rows, options) + '\n');
}

function printJson(data) {
  writeStdout(JSON.stringify(data, null, 2) + '\n');
}

function printTitle(text) {
  writeStdout(bold(text) + '\n');
}

function printKeyValues(pairs) {
  const width = pairs.reduce(function (max, pair) { return Math.max(max, displayWidth(pair[0])); }, 0);
  for (let i = 0; i < pairs.length; i++) {
    writeStdout(dim(pad(pairs[i][0], width)) + '  ' + pairs[i][1] + '\n');
  }
}

function printSection(text) {
  writeStdout('\n' + bold(text) + '\n');
}

function printWarning(text) {
  writeStderr(yellow('警告：' + text) + '\n');
}

function printWarnings(messages) {
  const list = messages || [];
  for (let i = 0; i < list.length; i++) printWarning(list[i]);
}

function printStatus(text) {
  writeStderr(dim(text) + '\n');
}

function printError(text) {
  writeStderr(red('错误：' + text) + '\n');
}

function printSuccess(text) {
  writeStderr(green(text) + '\n');
}

// null/undefined/'' 显示为 '-'，0 等其他值原样转成字符串。
function orDash(value) {
  if (value === null || value === undefined || value === '') return '-';
  return String(value);
}

function signedMoney(value) {
  const n = Number(value) || 0;
  const text = n.toFixed(2);
  if (n > 0) return '+' + text;
  return text;
}

module.exports = {
  runWithOutput,
  setColor,
  isColorEnabled,
  bold,
  dim,
  red,
  green,
  yellow,
  cyan,
  displayWidth,
  renderTable,
  printTable,
  printJson,
  printTitle,
  printKeyValues,
  printSection,
  printWarning,
  printWarnings,
  printStatus,
  printError,
  printSuccess,
  orDash,
  signedMoney
};
