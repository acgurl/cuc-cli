'use strict';

// 默认脱敏；只有 CLI 在本地 TTY 显式开启时才输出原文。
let raw = false;

function setRaw(enabled) {
  raw = !!enabled;
}

function isRaw() {
  return raw;
}

function textOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  return String(value);
}

function maskMiddle(value, head, tail) {
  const text = textOrNull(value);
  if (!text) return null;
  if (text.indexOf('*') !== -1) return text;
  const chars = Array.from(text);
  if (chars.length <= head + tail) {
    return chars[0] + '*'.repeat(Math.max(1, chars.length - 1));
  }
  return chars.slice(0, head).join('') +
    '*'.repeat(chars.length - head - tail) +
    chars.slice(-tail).join('');
}

function maskName(value) {
  const text = textOrNull(value);
  if (!text) return null;
  if (text.indexOf('*') !== -1) return text;
  const chars = Array.from(text);
  if (chars.length <= 1) return '*';
  return chars[0] + '*'.repeat(chars.length - 1);
}

function maskStudentId(value) {
  const text = textOrNull(value);
  if (!text) return null;
  if (text.indexOf('*') !== -1) return text;
  if (/^\d{6,}$/.test(text)) return maskMiddle(text, 4, 2);
  return maskMiddle(text, 2, 1);
}

function maskPhone(value) {
  const text = textOrNull(value);
  if (!text) return null;
  if (text.indexOf('*') !== -1) return text;
  if (text.length >= 7) return text.slice(0, 3) + '****' + text.slice(-4);
  return text;
}

function maskIdNumber(value) {
  const text = textOrNull(value);
  if (!text) return null;
  if (text.indexOf('*') !== -1) return text;
  if (text.length === 18) return text.slice(0, 3) + '****' + text.slice(6, 10) + '****' + text.slice(16);
  if (text.length > 7) return text.slice(0, 3) + '****' + text.slice(-2);
  return text;
}

function maskPlate(value) {
  return maskMiddle(value, 2, 1);
}

function maskAccount(value) {
  const text = textOrNull(value);
  if (!text) return null;
  if (text.indexOf('*') !== -1) return text;
  if (/^\d{11}$/.test(text)) return maskPhone(text);
  if (/^\d{6,}$/.test(text)) return maskStudentId(text);
  return maskName(text);
}

function display(value, masker) {
  return raw ? textOrNull(value) : masker(value);
}

function displayName(value) {
  return display(value, maskName);
}

function displayNames(values) {
  return (values || []).map(displayName).filter(Boolean);
}

function displayStudentId(value) {
  return display(value, maskStudentId);
}

function displayPhone(value) {
  return display(value, maskPhone);
}

function displayIdNumber(value) {
  return display(value, maskIdNumber);
}

function displayPlate(value) {
  return display(value, maskPlate);
}

function displayAccount(value) {
  return display(value, maskAccount);
}

module.exports = {
  setRaw,
  isRaw,
  maskName,
  maskStudentId,
  maskPhone,
  maskIdNumber,
  maskPlate,
  maskAccount,
  displayName,
  displayNames,
  displayStudentId,
  displayPhone,
  displayIdNumber,
  displayPlate,
  displayAccount
};
