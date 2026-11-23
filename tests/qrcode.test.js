'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { encodeQr, renderQrTerminal, bchFormatBits, bchVersionBits } = require('../src/qrcode');

test('QR 编码：BCH 格式位与版本位符合 ISO/IEC 18004 标准向量', function () {
  // ECC Level L (01), Mask 0 -> 0x77C4
  assert.equal(bchFormatBits(0b01, 0), 0x77c4);
  // ECC Level L (01), Mask 1 -> 0x72F3
  assert.equal(bchFormatBits(0b01, 1), 0x72f3);
  // Version 7 -> 0x07C94
  assert.equal(bchVersionBits(7), 0x07c94);
});

test('QR 编码：微信确认链接生成 Version 4 矩阵，定位图案、定时图案与双份格式位一致', function () {
  const url = 'https://open.weixin.qq.com/connect/confirm?uuid=021BjXse4Oqv1w3A';
  const qr = encodeQr(url);
  assert.equal(qr.version, 4);
  assert.equal(qr.size, 33);
  assert.ok(qr.mask >= 0 && qr.mask <= 7);

  // 检查左上定位图案 7x7 外框与中心
  for (let i = 0; i < 7; i++) {
    assert.equal(qr.modules[0][i], 1);
    assert.equal(qr.modules[6][i], 1);
    assert.equal(qr.modules[i][0], 1);
    assert.equal(qr.modules[i][6], 1);
  }
  assert.equal(qr.modules[3][3], 1);
  // 固定暗模块 (4*version + 9, 8)
  assert.equal(qr.modules[4 * qr.version + 9][8], 1);

  // 验证格式信息两个副本完全一致
  const size = qr.size;
  const copy1 = [
    qr.modules[8][0], qr.modules[8][1], qr.modules[8][2], qr.modules[8][3],
    qr.modules[8][4], qr.modules[8][5], qr.modules[8][7], qr.modules[8][8],
    qr.modules[7][8], qr.modules[5][8], qr.modules[4][8], qr.modules[3][8],
    qr.modules[2][8], qr.modules[1][8], qr.modules[0][8]
  ];
  const copy2 = [
    qr.modules[size - 1][8], qr.modules[size - 2][8], qr.modules[size - 3][8], qr.modules[size - 4][8],
    qr.modules[size - 5][8], qr.modules[size - 6][8], qr.modules[size - 7][8],
    qr.modules[8][size - 8], qr.modules[8][size - 7], qr.modules[8][size - 6], qr.modules[8][size - 5],
    qr.modules[8][size - 4], qr.modules[8][size - 3], qr.modules[8][size - 2], qr.modules[8][size - 1]
  ];
  assert.deepEqual(copy1, copy2);
});

test('QR 编码：支持 Version 7 多块版本与超长内容拒绝', function () {
  const longText = 'https://open.weixin.qq.com/connect/confirm?uuid=' + 'a'.repeat(100);
  const qr = encodeQr(longText);
  assert.equal(qr.version, 7);
  assert.equal(qr.size, 45);

  assert.throws(function () {
    encodeQr('x'.repeat(300));
  }, /过长/);
});

test('QR 终端渲染：输出紧凑半块字符并支持彩色/无色模式', function () {
  const qr = encodeQr('https://open.weixin.qq.com/connect/confirm?uuid=test12345678');
  const colored = renderQrTerminal(qr, { color: true, quietZone: 2 });
  const plain = renderQrTerminal(qr, { color: false, quietZone: 2 });

  const coloredLines = colored.split('\n');
  const plainLines = plain.split('\n');
  assert.equal(coloredLines.length, Math.ceil((qr.size + 4) / 2));
  assert.equal(plainLines.length, Math.ceil((qr.size + 4) / 2));
  assert.ok(coloredLines[0].includes('\u001b[30;107m'));
  assert.ok(!plainLines[0].includes('\u001b['));
  assert.equal(plainLines[0].length, qr.size + 4);
});
