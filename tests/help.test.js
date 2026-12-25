'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { COMMANDS, helpText } = require('../src/cli');

const ALIASES = new Set(['timetable', 'act', 'message', 'inbox', 'notices', 'visit', 'library', 'classroom', 'inet', 'network', 'email', 'profiles', 'qr', 'idcode']);

test('总帮助覆盖全部主命令，别名不重复列出', function () {
  const help = helpText();
  Object.keys(COMMANDS).forEach(function (name) {
    if (ALIASES.has(name)) return;
    assert.match(help, new RegExp('cuc ' + name + '[\\s\\[]'), '总帮助缺少命令：' + name);
  });
});
