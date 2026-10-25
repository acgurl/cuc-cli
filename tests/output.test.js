'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Out = require('../src/output');

function captureStdout(fn) {
  const original = process.stdout.write;
  let text = '';
  process.stdout.write = function (chunk) {
    text += String(chunk);
    return true;
  };
  try {
    fn();
  } finally {
    process.stdout.write = original;
  }
  return text;
}

test('表格按中英文宽度对齐并截断超长单元格', function () {
  Out.setColor(false);
  const text = Out.renderTable(
    ['ID', '名称'],
    [['1', '一一'], ['22', '一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十']],
    { maxWidth: 10 }
  );
  const lines = text.split('\n');
  assert.equal(lines[0].trimEnd(), 'ID  名称');
  assert.equal(lines[1].trimEnd(), '1   一一');
  assert.ok(lines[2].includes('…'));
  assert.equal(Out.displayWidth(lines[2]), 2 + 2 + 10);
});

test('键值、标题、分区与空表格输出格式', function () {
  Out.setColor(false);
  assert.equal(captureStdout(function () { Out.printTitle('标题'); }), '标题\n');
  assert.equal(
    captureStdout(function () { Out.printKeyValues([['短', 'a'], ['长键', 'b']]); }),
    '短    a\n长键  b\n'
  );
  assert.equal(captureStdout(function () { Out.printSection('分区'); }), '\n分区\n');
  assert.equal(captureStdout(function () { Out.printTable(['A'], []); }), '（无数据）\n');
  assert.equal(captureStdout(function () { Out.printJson({ a: 1 }); }), '{\n  "a": 1\n}\n');
});

test('金额格式化保留两位并给正数加号', function () {
  assert.equal(Out.signedMoney(12.5), '+12.50');
  assert.equal(Out.signedMoney(-3), '-3.00');
  assert.equal(Out.signedMoney(0), '0.00');
  assert.equal(Out.signedMoney('bad'), '0.00');
});
