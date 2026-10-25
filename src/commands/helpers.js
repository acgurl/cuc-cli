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

function portalClientFor(Client, session) {
  return new Client({
    jar: session.jar,
    tokens: session.tokens && session.tokens.activity,
    onTokens: function (tokens) {
      const merged = Object.assign({}, session.tokens || {}, { activity: tokens });
      session.tokens = merged;
      saveSession(session.jar, { source: session.source, username: session.username, tokens: merged });
    }
  });
}

function persistSession(session) {
  saveSession(session.jar, { source: session.source, username: session.username, tokens: session.tokens });
}

module.exports = { parseIntegerFlag, pageSummary, portalClientFor, persistSession };
