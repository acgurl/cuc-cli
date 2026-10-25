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

module.exports = { numberOrNull, stringOrNull };
