'use strict';

const readline = require('node:readline');
const { spawn } = require('node:child_process');
const { CUCError, CODES } = require('./errors');

function promptText(question) {
  return new Promise(function (resolve, reject) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
    let settled = false;
    rl.on('SIGINT', function () {
      if (!settled) {
        settled = true;
        rl.close();
        reject(new CUCError(CODES.CANCELLED, '已取消'));
      }
    });
    rl.question(question, function (answer) {
      if (settled) return;
      settled = true;
      rl.close();
      resolve(answer);
    });
  });
}

function promptHidden(question) {
  return new Promise(function (resolve, reject) {
    if (!process.stdin.isTTY) {
      reject(new CUCError(CODES.INVALID_PARAM, '当前不是交互终端，请用 --password-stdin 或环境变量 CUC_PASSWORD 提供密码'));
      return;
    }
    process.stdout.write(question);
    const stdin = process.stdin;
    let value = '';
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    function cleanup() {
      stdin.removeListener('data', onData);
      stdin.setRawMode(!!wasRaw);
      stdin.pause();
      process.stdout.write('\n');
    }

    function onData(chunk) {
      const text = String(chunk);
      for (let i = 0; i < text.length; i++) {
        const ch = text.charAt(i);
        if (ch === '\u0003') {
          cleanup();
          reject(new CUCError(CODES.CANCELLED, '已取消'));
          return;
        }
        if (ch === '\r' || ch === '\n') {
          cleanup();
          resolve(value);
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          value = value.slice(0, -1);
          continue;
        }
        value += ch;
      }
    }

    stdin.on('data', onData);
  });
}

function openFile(filePath) {
  let command;
  let args;
  if (process.platform === 'win32') {
    command = 'cmd';
    args = ['/c', 'start', '', filePath];
  } else if (process.platform === 'darwin') {
    command = 'open';
    args = [filePath];
  } else {
    command = 'xdg-open';
    args = [filePath];
  }
  const child = spawn(command, args, { detached: true, stdio: 'ignore' });
  child.unref();
}

module.exports = { promptText, promptHidden, openFile };
