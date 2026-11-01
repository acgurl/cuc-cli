'use strict';

const { CUCError, CODES } = require('../errors');
const { saveSession } = require('../store');

function parseIntegerFlag(flags, name, min, max) {
  if (flags[name] === undefined) return undefined;
  if (typeof flags[name] === 'boolean') {
    throw new CUCError(CODES.INVALID_PARAM, '选项 --' + name + ' 需要一个数值');
  }
  const value = Number(flags[name]);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new CUCError(CODES.INVALID_PARAM, '--' + name + ' 应为 ' + min + '-' + max + ' 的整数');
  }
  return value;
}

// 位置参数优先，其次 --id；pattern 不匹配时抛出带示例的用法错误。
function requireId(positionals, flags, message, pattern) {
  const id = positionals[2] || flags.id;
  if (!id || (pattern && !pattern.test(String(id)))) {
    throw new CUCError(CODES.INVALID_PARAM, message);
  }
  return String(id);
}

function pageSummary(data, options) {
  const opts = options || {};
  const pairs = [[opts.totalLabel || '总数', String(data.total)]];
  if (opts.extra) pairs.push.apply(pairs, opts.extra);
  if (data.fetchedPages) {
    pairs.push(['页数', String(data.fetchedPages)]);
  } else {
    const totalPages = opts.totalPages === undefined ? (data.totalPages || 0) : opts.totalPages;
    pairs.push(['页码', data.page + ' / ' + totalPages]);
  }
  return pairs;
}

function persistSession(session) {
  saveSession(session.jar, { source: session.source, username: session.username, tokens: session.tokens });
}

// 基于 Cookie 会话的站点客户端：站点会话重建后回写本地会话。
function jarClientFor(Client, session) {
  return new Client(session.jar, {
    onJarChange: function () { persistSession(session); }
  });
}

// 基于 apps.cuc.edu.cn JWT 的门户客户端：令牌刷新后回写本地会话。
function portalClientFor(Client, session) {
  return new Client({
    jar: session.jar,
    tokens: session.tokens && session.tokens.activity,
    onTokens: function (tokens) {
      session.tokens = Object.assign({}, session.tokens || {}, { activity: tokens });
      persistSession(session);
    }
  });
}

// 无子命令时打印帮助并返回 null；未知子命令在要求登录之前就报错。
function pickSubcommand(positionals, table, helpText, label) {
  const sub = positionals[1];
  if (!sub) {
    process.stdout.write(helpText());
    return null;
  }
  if (!Object.prototype.hasOwnProperty.call(table, sub)) {
    throw new CUCError(CODES.INVALID_PARAM, '未知' + label + '命令：' + sub);
  }
  return table[sub];
}

module.exports = {
  parseIntegerFlag,
  requireId,
  pageSummary,
  persistSession,
  jarClientFor,
  portalClientFor,
  pickSubcommand
};
