'use strict';

const privacy = require('../privacy');
const { htmlToText, splitList } = require('../util');
const { numberOrNull, stringOrNull, textOrNull } = require('./common');

function normalizeNoticeColumn(row) {
  const r = row || {};
  return {
    id: stringOrNull(r.LMDM),
    name: textOrNull(r.LMMC),
    nameEn: textOrNull(r.LMMC_YW),
    description: textOrNull(r.ZTMS),
    audience: textOrNull(r.LLQX),
    order: numberOrNull(r.PX)
  };
}

function parseNoticeAttachments(fj, fileName, fjList) {
  if (Array.isArray(fjList) && fjList.length) {
    return fjList.map(function (item) {
      const f = item || {};
      return {
        id: stringOrNull(f.FJ || f.WID || f.id || f.fileId),
        name: textOrNull(f.FILE_NAME || f.fileName || f.name || f.MC),
        url: textOrNull(f.URL || f.url || f.downloadUrl)
      };
    }).filter(function (item) { return item.id || item.name || item.url; });
  }
  const ids = splitList(fj || '');
  const names = splitList(fileName || '');
  const count = Math.max(ids.length, names.length);
  if (!count) return [];
  const items = [];
  for (let i = 0; i < count; i++) {
    const id = ids[i] || null;
    const name = names[i] || null;
    if (id || name) items.push({ id: id, name: name });
  }
  return items;
}

function normalizeNoticeItem(row) {
  const r = row || {};
  return {
    id: stringOrNull(r.GGDM),
    title: textOrNull(r.GGBT),
    summary: textOrNull(r.GGZY),
    columnId: stringOrNull(r.LMDM),
    columnName: textOrNull(r.LMDM_DISPLAY),
    department: textOrNull(r.FBBM),
    publisherId: stringOrNull(r.FBR),
    publisher: textOrNull(r.FBRXM),
    publishTime: textOrNull(r.FBSJ),
    expireTime: textOrNull(r.YXSJ),
    read: String(r.SFYD) === '1',
    pinned: String(r.SFZD) === '1',
    pcUrl: textOrNull(r.PCURL),
    mobileUrl: textOrNull(r.YDURL),
    attachments: parseNoticeAttachments(r.FJ, r.FILE_NAME)
  };
}

function normalizeNoticeDetail(data) {
  const payload = data || {};
  const g = payload.GG_DATA || payload;
  const channels = splitList(g.TXFS_DISPLAY || '');
  return {
    id: stringOrNull(g.GGDM),
    title: textOrNull(g.GGBT),
    columnId: stringOrNull(g.LMDM),
    department: textOrNull(g.FBBM_DISPLAY || g.FBBM),
    publisherId: stringOrNull(g.FBR),
    publisher: textOrNull(g.FBRXM),
    publishTime: textOrNull(g.FBSJ),
    channels: channels,
    readCount: numberOrNull(g.YDS),
    content: htmlToText(g.GGNR),
    attachments: parseNoticeAttachments(g.FJ, g.FILE_NAME, payload.FJ_LIST)
  };
}

function normalizePortalCourseTodo(row) {
  const r = row || {};
  return {
    id: stringOrNull(r.id),
    courseId: numberOrNull(r.course_id),
    courseCode: stringOrNull(r.course_code),
    courseName: textOrNull(r.course_name),
    title: textOrNull(r.title),
    type: textOrNull(r.type),
    endTime: textOrNull(r.end_time),
    url: textOrNull(r.url),
    mobileUrl: textOrNull(r.h5_url)
  };
}

function normalizePortalAdminTodo(row) {
  const r = row || {};
  return {
    id: textOrNull(r.id) || textOrNull(r.wid) || textOrNull(r.taskId),
    title: textOrNull(r.title) || textOrNull(r.taskName) || textOrNull(r.subject) || textOrNull(r.name),
    source: textOrNull(r.appName || r.systemName || r.source),
    time: textOrNull(r.createTime || r.startTime || r.time),
    status: textOrNull(r.status || r.state),
    url: textOrNull(r.url || r.pcUrl || r.taskUrl)
  };
}

function normalizePortalSchedule(data) {
  const d = data || {};
  const lessonConfig = (Array.isArray(d.lessonConfig) ? d.lessonConfig : []).map(function (item) {
    const c = item || {};
    return {
      code: stringOrNull(c.lessonCode),
      startTime: textOrNull(c.lessonStartTime),
      endTime: textOrNull(c.lessonEndTime)
    };
  });

  const rawDates = d.datas && typeof d.datas === 'object' && !Array.isArray(d.datas) ? d.datas : {};
  const dates = {};
  Object.keys(rawDates).forEach(function (dateKey) {
    const list = Array.isArray(rawDates[dateKey]) ? rawDates[dateKey] : [];
    dates[dateKey] = list.map(function (entry) {
      if (!entry || typeof entry !== 'object') return entry;
      return {
        title: textOrNull(entry.courseName || entry.title || entry.name || entry.subject),
        location: textOrNull(entry.classroom || entry.location || entry.address || entry.place),
        teacher: textOrNull(entry.teacher || entry.teacherName),
        startTime: textOrNull(entry.startTime || entry.beginTime),
        endTime: textOrNull(entry.endTime),
        lesson: textOrNull(entry.lesson || entry.section || entry.lessonCode),
        type: textOrNull(entry.type || entry.category)
      };
    });
  });

  return {
    lessonConfig: lessonConfig,
    dates: dates
  };
}

function maskPersonalInfoValue(label, value) {
  const key = String(label || '');
  if (/手机|电话|mobile|phone/i.test(key)) return privacy.displayPhone(value);
  if (/邮箱|mail/i.test(key)) return privacy.displayEmail(value);
  if (/学号|工号|账号|account|id/i.test(key)) return privacy.displayAccount(value);
  if (/姓名|name/i.test(key)) return privacy.displayName(value);
  return textOrNull(value);
}

function normalizePortalProfile(user, personalData) {
  const u = user || {};
  const pd = personalData || {};
  const pi = pd.personalInfo || null;
  const infoList = pi && Array.isArray(pi.infoList) ? pi.infoList.filter(function (item) {
    return item && typeof item === 'object';
  }).map(function (item) {
    const label = textOrNull(item.title || item.name || item.label || item.key);
    const val = item.value !== undefined ? item.value : item.content;
    return {
      label: label,
      value: maskPersonalInfoValue(label, val)
    };
  }).filter(function (item) {
    return item.label || item.value;
  }) : null;

  return {
    account: privacy.displayAccount(u.userAccount),
    name: privacy.displayName(u.userName),
    phone: privacy.displayPhone(u.phone),
    email: privacy.displayEmail(u.email),
    category: textOrNull(u.categoryName),
    department: textOrNull(u.deptName),
    enterSchoolDate: textOrNull(u.enterSchoolDate),
    lifeCycle: textOrNull(u.lifeCycle),
    orgs: Array.isArray(u.orgs) ? u.orgs : [],
    registrationWid: stringOrNull(pd.stuRegistrationWid),
    personalInfo: pi ? {
      isDisplay: pi.isDisplay !== undefined ? !!pi.isDisplay : null,
      infoList: infoList || []
    } : null
  };
}

function normalizePortalService(row, categoryName) {
  const r = row || {};
  return {
    id: stringOrNull(r.serviceId || r.appId),
    name: textOrNull(r.serviceName || r.appName),
    category: textOrNull(categoryName || r.typeName),
    url: textOrNull(r.pcAccessUrl || r.mobileAccessUrl || r.serviceUrl || r.appUrl || r.pcUrl || r.url),
    description: textOrNull(r.serviceDesc || r.description)
  };
}

function parseJsonMaybeDouble(value) {
  let current = value;
  for (let i = 0; i < 2 && typeof current === 'string'; i++) {
    const trimmed = current.trim();
    if (!trimmed) return null;
    try {
      current = JSON.parse(trimmed);
    } catch (error) {
      return i === 0 ? null : current;
    }
  }
  return current && typeof current === 'object' ? current : null;
}

function normalizePortalHotline(data) {
  const d = data || {};
  const cfg = parseJsonMaybeDouble(d.config) || {};
  return {
    phoneUrl: textOrNull(cfg.phoneUrl),
    safetyUrl: textOrNull(cfg.safetyUrl)
  };
}

module.exports = {
  normalizeNoticeColumn,
  normalizeNoticeItem,
  normalizeNoticeDetail,
  normalizePortalCourseTodo,
  normalizePortalAdminTodo,
  normalizePortalSchedule,
  normalizePortalProfile,
  normalizePortalService,
  normalizePortalHotline
};
