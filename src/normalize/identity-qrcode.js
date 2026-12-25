'use strict';

const privacy = require('../privacy');
const { numberOrNull, stringOrNull, textOrNull } = require('./common');

function normalizeIdentityQrScene(row) {
  const r = row || {};
  const description = textOrNull(r.sceneDesc);
  let descriptions = [];
  if (Array.isArray(r.sceneDescList)) {
    descriptions = r.sceneDescList.map(textOrNull).filter(Boolean);
  }
  if (!descriptions.length && description) {
    descriptions = [description];
  }
  return {
    id: stringOrNull(r.wid),
    name: textOrNull(r.sceneName),
    type: textOrNull(r.qrcodeType),
    description: description,
    descriptions: descriptions,
    status: numberOrNull(r.status)
  };
}

function normalizeIdentityQrSex(value) {
  if (value === null || value === undefined || value === '') return null;
  const code = String(value).trim();
  if (code === '0') return 'male';
  if (code === '1') return 'female';
  return null;
}

function normalizeIdentityQrInfo(parsed) {
  const p = parsed || {};
  const tabs = Array.isArray(p.tabList) ? p.tabList : [];
  return {
    enabled: Boolean(p.enabled),
    user: {
      name: privacy.displayName(p.userName),
      studentId: privacy.displayStudentId(p.userId),
      category: textOrNull(p.categoryName),
      org: textOrNull(p.userOrg),
      sex: normalizeIdentityQrSex(p.sex)
    },
    scenes: tabs.map(normalizeIdentityQrScene),
    helpDesc: textOrNull(p.helpDesc),
    configDesc: textOrNull(p.configDesc),
    usageLogEnabled: Boolean(p.usageLogEnabled)
  };
}

function normalizeIdentityQrCode(info, scene, photo, nowMs) {
  const generatedMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const validTime = numberOrNull(photo && photo.validTime);
  const generatedAt = new Date(generatedMs).toISOString();
  const expiresAt = validTime !== null && validTime > 0
    ? new Date(generatedMs + validTime * 1000).toISOString()
    : null;

  return {
    enabled: Boolean(info && info.enabled),
    user: (info && info.user) || null,
    scene: scene || null,
    scenes: (info && info.scenes) || [],
    helpDesc: (info && info.helpDesc) || null,
    configDesc: (info && info.configDesc) || null,
    usageLogEnabled: Boolean(info && info.usageLogEnabled),
    validTime: validTime,
    generatedAt: generatedAt,
    expiresAt: expiresAt,
    qrMimeType: (photo && photo.mimeType) || null,
    qrBase64: (photo && photo.base64) || null
  };
}

module.exports = {
  normalizeIdentityQrScene,
  normalizeIdentityQrInfo,
  normalizeIdentityQrCode
};
