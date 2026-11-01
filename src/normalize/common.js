'use strict';

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return isFinite(n) ? n : null;
}

function stringOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  return String(value);
}

// 与 stringOrNull 不同：先去掉首尾空白，纯空白视为缺失。
function textOrNull(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text || null;
}

module.exports = { numberOrNull, stringOrNull, textOrNull };
