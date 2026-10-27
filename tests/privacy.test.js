'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const privacy = require('../src/privacy');

test('默认脱敏：姓名、学号、手机号、证件号与车牌', function () {
  assert.equal(privacy.displayName('测试学生'), '测***');
  assert.equal(privacy.displayName('张三'), '张*');
  assert.equal(privacy.displayName(null), null);
  assert.equal(privacy.displayStudentId('209999999999'), '2099******99');
  assert.equal(privacy.displayStudentId('A12345'), 'A1***5');
  assert.equal(privacy.displayPhone('13800000000'), '138****0000');
  assert.equal(privacy.displayIdNumber('110101200001011234'), '110****2000****34');
  assert.equal(privacy.displayPlate('京A12345'), '京A****5');
  assert.equal(privacy.displayAccount('209999999999'), '2099******99');
  assert.equal(privacy.displayAccount('13800000000'), '138****0000');
  assert.deepEqual(privacy.displayNames(['张三', '李四', null]), ['张*', '李*']);
});

test('已脱敏值保持原样，避免重复打码', function () {
  assert.equal(privacy.displayName('张*'), '张*');
  assert.equal(privacy.displayStudentId('2099******99'), '2099******99');
  assert.equal(privacy.displayPhone('138****0000'), '138****0000');
  assert.equal(privacy.displayIdNumber('110****2000****34'), '110****2000****34');
});

test('显式开启后输出原文，关闭后恢复脱敏', function () {
  privacy.setRaw(true);
  try {
    assert.equal(privacy.isRaw(), true);
    assert.equal(privacy.displayName('测试学生'), '测试学生');
    assert.equal(privacy.displayStudentId('209999999999'), '209999999999');
    assert.equal(privacy.displayPhone('13800000000'), '13800000000');
  } finally {
    privacy.setRaw(false);
  }
  assert.equal(privacy.isRaw(), false);
  assert.equal(privacy.displayName('测试学生'), '测***');
});
