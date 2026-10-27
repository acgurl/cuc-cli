'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// 扫描器自身包含用于匹配的关键词，跳过以免自检误报。
const SKIP_FILES = new Set(['scripts/check-pii.js']);

const TEXT_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.json', '.md', '.txt', '.yml', '.yaml',
  '.html', '.css', '.xml', '.sh', '.ps1', '.csv', '.env'
]);

// 测试夹具中允许使用的合成值。
const ALLOWED = new Set([
  '13800000000',
  '13800001111',
  '110101200001011234',
  '209999999999',
  '000000000000'
]);

const PATTERNS = [
  {
    name: '疑似学号',
    regex: /\b20\d{10}\b/g
  },
  {
    name: '疑似身份证号',
    regex: /\b[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]\b/g
  },
  {
    name: '疑似手机号',
    regex: /\b1[3-9]\d{9}\b/g
  },
  {
    name: '疑似未脱敏姓名',
    regex: /(?:姓名|报告人|联系人)[：:\s|]+([\u4e00-\u9fa5]{2,6})/g,
    group: 1
  }
];

function gitFiles(args) {
  return execFileSync('git', args, { encoding: 'utf8' })
    .split('\n')
    .map(function (line) { return line.trim(); })
    .filter(Boolean);
}

function targetFiles(argv) {
  const args = argv.filter(function (item) { return item !== '--all'; });
  if (args.length) return args;
  if (argv.indexOf('--all') !== -1) {
    return gitFiles(['ls-files', '--cached', '--others', '--exclude-standard']);
  }
  return gitFiles(['diff', '--cached', '--name-only', '--diff-filter=ACMR']);
}

function lineNumber(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text[i] === '\n') line++;
  return line;
}

function scanFile(file) {
  if (SKIP_FILES.has(file.replace(/\\/g, '/'))) return [];
  const extension = path.extname(file).toLowerCase();
  if (!TEXT_EXTENSIONS.has(extension) && path.basename(file) !== '.gitignore') return [];
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    return [];
  }
  if (text.indexOf('\0') !== -1) return [];

  const findings = [];
  for (const pattern of PATTERNS) {
    pattern.regex.lastIndex = 0;
    let match;
    while ((match = pattern.regex.exec(text)) !== null) {
      const value = match[pattern.group || 0];
      if (ALLOWED.has(value)) continue;
      findings.push({
        file: file,
        line: lineNumber(text, match.index),
        name: pattern.name,
        value: value
      });
    }
  }
  return findings;
}

function main(argv) {
  const files = targetFiles(argv || []);
  const findings = [];
  for (const file of files) {
    findings.push.apply(findings, scanFile(file));
  }

  if (!findings.length) return 0;
  process.stderr.write('检测到疑似个人信息，请脱敏后再提交：\n');
  for (const item of findings) {
    process.stderr.write('  ' + item.file + ':' + item.line + '  ' + item.name + '：' + item.value + '\n');
  }
  return 1;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = { main, scanFile, ALLOWED, PATTERNS };
