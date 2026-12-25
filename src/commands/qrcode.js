'use strict';

const fs = require('node:fs');
const Out = require('../output');
const { requireSession } = require('../auth/session');
const { IdentityQrCodeClient } = require('../identity-qrcode');
const { decodePngQrMatrix, renderQrTerminal } = require('../qrcode');
const { ensureHome, identityQrCodePath } = require('../store');
const { openFile } = require('../prompt');
const { jarClientFor, pickSubcommand } = require('./helpers');

const QRCODE_USAGE = [
  '  cuc qrcode show [--scene ID|名称] [--open]   获取动态校园身份二维码（终端直接渲染，--open 打开原图）',
  '  cuc qrcode info                              查看校园身份二维码元数据与可用场景'
];

function qrcodeHelpText() {
  return ['校园身份二维码命令（sso.cuc.edu.cn）：']
    .concat(QRCODE_USAGE)
    .concat(['', '  二维码有效期约 15 秒，请及时使用；支持别名 cuc qr 与 cuc idcode。'])
    .join('\n') + '\n';
}

function formatClock(iso) {
  if (!iso) return null;
  const date = new Date(iso);
  if (isNaN(date.getTime())) return null;
  const pad = function (n) { return n < 10 ? '0' + n : String(n); };
  return pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds());
}

function sceneDescription(scene, fallback) {
  if (scene && Array.isArray(scene.descriptions) && scene.descriptions.length) {
    return scene.descriptions.join('；');
  }
  return (scene && scene.description) || fallback || '-';
}

function formatSex(sex) {
  if (sex === 'male') return '男';
  if (sex === 'female') return '女';
  return '-';
}

async function handleShow(client, flags, positionals) {
  const scene = flags.scene || positionals[2];
  const data = await client.qrCode({ scene: scene });
  if (flags.json) return Out.printJson(data);

  const user = data.user || {};
  const clock = formatClock(data.expiresAt);
  const validText = data.validTime
    ? data.validTime + ' 秒' + (clock ? '（约 ' + clock + ' 过期）' : '')
    : '-';

  Out.printTitle('校园身份二维码');
  Out.printKeyValues([
    ['姓名', user.name || '-'],
    ['学工号', user.studentId || '-'],
    ['身份类别', user.category || '-'],
    ['所属组织', user.org || '-'],
    ['使用场景', (data.scene && (data.scene.name || data.scene.id)) || '-'],
    ['场景说明', sceneDescription(data.scene, data.configDesc)],
    ['有效期', validText]
  ]);

  const buffer = data.qrBase64 ? Buffer.from(data.qrBase64, 'base64') : null;
  const matrix = buffer ? decodePngQrMatrix(buffer) : null;
  if (matrix) {
    process.stdout.write('\n' + renderQrTerminal(matrix, {
      color: Out.isColorEnabled(),
      quietZone: 2
    }) + '\n\n');
  } else {
    Out.printStatus('当前二维码图片未能解析为终端字符矩阵，请加 --open 打开原图查看');
  }

  if (flags.open && buffer) {
    ensureHome();
    const file = identityQrCodePath();
    fs.writeFileSync(file, buffer, { mode: 0o600 });
    const opened = await openFile(file);
    if (opened && opened.opened) {
      Out.printStatus('已保存并打开二维码原图：' + file);
    } else {
      Out.printStatus('未能自动打开图片，已保存至：' + file);
    }
  }
}

async function handleInfo(client, flags) {
  const data = await client.info();
  if (flags.json) return Out.printJson(data);

  const user = data.user || {};
  Out.printTitle('校园身份二维码信息');
  Out.printKeyValues([
    ['启用状态', data.enabled ? '已启用' : '未启用'],
    ['姓名', user.name || '-'],
    ['学工号', user.studentId || '-'],
    ['性别', formatSex(user.sex)],
    ['身份类别', user.category || '-'],
    ['所属组织', user.org || '-'],
    ['提示说明', data.configDesc || data.helpDesc || '-'],
    ['使用记录', data.usageLogEnabled ? '已启用' : '未启用']
  ]);

  Out.printSection('可用场景');
  Out.printTable(
    ['名称', '类型', 'ID', '状态', '说明'],
    (data.scenes || []).map(function (item) {
      return [
        item.name || '-',
        item.type || '-',
        item.id || '-',
        item.status === 1 ? '启用' : '停用',
        sceneDescription(item)
      ];
    })
  );
}

const SUBCOMMANDS = {
  show: handleShow,
  info: handleInfo,
  scenes: handleInfo
};

async function handleQrcode(positionals, flags) {
  const run = pickSubcommand(positionals, SUBCOMMANDS, qrcodeHelpText, '校园身份二维码');
  if (!run) return;
  return run(jarClientFor(IdentityQrCodeClient, requireSession()), flags, positionals);
}

module.exports = { handleQrcode, QRCODE_USAGE };
