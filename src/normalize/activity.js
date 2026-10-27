'use strict';

const { htmlToText } = require('../util');
const { numberOrNull } = require('./common');
const privacy = require('../privacy');

const ACTIVITY_APP = 'https://apps.cuc.edu.cn';

function absoluteCampusUrl(value) {
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  return ACTIVITY_APP + (value.charAt(0) === '/' ? value : '/' + value);
}

function formatActivityTime(value) {
  if (value === null || value === undefined || value === '') return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?/.exec(String(value));
  if (!match) return String(value);
  if (!match[2] || match[2] === '00:00') return match[1];
  return match[1] + ' ' + match[2];
}

function normalizeActivity(row) {
  const r = row || {};
  return {
    id: r.id === undefined ? null : r.id,
    title: r.title || null,
    url: r.id === undefined || r.id === null ? null : ACTIVITY_APP + '/activity/' + r.id,
    categoryId: r.category === undefined ? null : r.category,
    categoryName: r.category_name || null,
    cover: absoluteCampusUrl(r.cover),
    banner: absoluteCampusUrl(r.banner_image),
    summary: r.summary || null,
    location: r.location || null,
    startTime: formatActivityTime(r.start_time),
    endTime: formatActivityTime(r.end_time),
    registrationStart: formatActivityTime(r.registration_start),
    registrationEnd: formatActivityTime(r.registration_end),
    maxParticipants: numberOrNull(r.max_participants),
    currentParticipants: numberOrNull(r.current_participants),
    availableSlots: numberOrNull(r.available_slots),
    status: {
      code: r.status === undefined ? null : r.status,
      label: r.status_label || null
    },
    effectiveStatus: {
      code: r.effective_status === undefined ? null : r.effective_status,
      label: r.effective_status_label || r.status_label || null
    },
    hasCredit: !!r.has_credit,
    organizer: r.organizer_dept_name || null,
    tags: Array.isArray(r.tags) ? r.tags : [],
    registrationType: r.registration_type === undefined ? null : r.registration_type,
    attachmentRequired: !!r.attachment_required,
    isFeatured: !!r.is_featured,
    isFavorited: !!r.is_favorited,
    myRegistrationStatus: r.user_registration_status === undefined ? null : r.user_registration_status
  };
}

function normalizeActivitySession(row) {
  const r = row || {};
  return {
    id: r.id === undefined ? null : r.id,
    name: r.name || null,
    startTime: formatActivityTime(r.start_time),
    endTime: formatActivityTime(r.end_time)
  };
}

function normalizeActivityDetail(row) {
  const r = row || {};
  return Object.assign(normalizeActivity(r), {
    description: htmlToText(r.description),
    content: htmlToText(r.content),
    contactPerson: privacy.displayName(r.contact_person),
    targetAudience: r.target_audience || null,
    cancelDeadlineHours: numberOrNull(r.cancel_deadline_hrs),
    requireCheckin: !!r.require_checkin,
    requireCheckout: !!r.require_checkout,
    allowAlumni: !!r.allow_alumni,
    createTime: formatActivityTime(r.create_datetime),
    updateTime: formatActivityTime(r.update_datetime),
    sessions: Array.isArray(r.sessions) ? r.sessions.map(normalizeActivitySession) : []
  });
}

function normalizeActivityCategory(row) {
  const r = row || {};
  return {
    id: r.id === undefined ? null : r.id,
    name: r.name || null,
    code: r.code || null,
    icon: r.icon || null,
    sort: numberOrNull(r.sort),
    active: r.is_active !== false
  };
}

function normalizeActivityStats(row) {
  const r = row || {};
  return {
    totalActivities: numberOrNull(r.total_activities),
    myRegistrations: numberOrNull(r.my_registrations),
    myWaitlist: numberOrNull(r.my_waitlist),
    myFavorites: numberOrNull(r.my_favorites),
    myCredits: numberOrNull(r.my_credits)
  };
}

function normalizeActivityRegistration(row) {
  const r = row || {};
  return {
    id: r.id === undefined ? null : r.id,
    activityId: r.activity === undefined ? null : r.activity,
    title: r.activity_title || null,
    cover: absoluteCampusUrl(r.activity_cover),
    startTime: formatActivityTime(r.activity_start_time),
    endTime: formatActivityTime(r.activity_end_time),
    location: r.activity_location || null,
    status: r.status === undefined ? null : r.status,
    statusLabel: r.status_label || null,
    waitlistPosition: r.waitlist_position === undefined ? null : r.waitlist_position,
    registeredAt: formatActivityTime(r.create_datetime),
    sessions: Array.isArray(r.sessions) ? r.sessions.map(normalizeActivitySession) : []
  };
}

function activitySummaryFields(row) {
  return {
    title: row.activity_title || row.title || null,
    cover: absoluteCampusUrl(row.activity_cover || row.cover),
    startTime: formatActivityTime(row.activity_start_time || row.start_time),
    endTime: formatActivityTime(row.activity_end_time || row.end_time),
    location: row.activity_location || row.location || null
  };
}

function normalizeActivityFavorite(row) {
  const r = row || {};
  return {
    id: r.activity === undefined ? r.id : r.activity,
    ...activitySummaryFields(r),
    categoryName: r.category_name || null,
    favoritedAt: formatActivityTime(r.create_datetime)
  };
}

function normalizeActivityTicket(row) {
  const r = row || {};
  return {
    id: r.id === undefined ? null : r.id,
    ticketNo: r.ticket_no || null,
    ...activitySummaryFields(r),
    sessionName: r.session_name || null,
    checkinStatus: r.checkin_status_label || null
  };
}

function normalizeActivityCalendarEvent(row) {
  const r = row || {};
  const id = r.activity_id === undefined ? r.id : r.activity_id;
  return {
    id: id === undefined ? null : (isFinite(Number(id)) ? Number(id) : id),
    title: r.title || null,
    location: r.location || null,
    startTime: formatActivityTime(r.start_time),
    endTime: formatActivityTime(r.end_time),
    categoryName: r.category || null,
    cover: absoluteCampusUrl(r.cover),
    registrationStatus: r.registration_status === undefined ? null : r.registration_status
  };
}

module.exports = {
  absoluteCampusUrl,
  formatActivityTime,
  normalizeActivity,
  normalizeActivitySession,
  normalizeActivityDetail,
  normalizeActivityCategory,
  normalizeActivityStats,
  normalizeActivityRegistration,
  normalizeActivityFavorite,
  normalizeActivityTicket,
  normalizeActivityCalendarEvent
};
