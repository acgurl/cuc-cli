'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const privacy = require('../src/privacy');
const { PortalClient } = require('../src/portal');
const {
  normalizeNoticeColumn,
  normalizeNoticeItem,
  normalizeNoticeDetail,
  normalizePortalCourseTodo,
  normalizePortalAdminTodo,
  normalizePortalSchedule,
  normalizePortalProfile,
  normalizePortalService,
  normalizePortalHotline
} = require('../src/normalize');

function mockResponse(status, body) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    status: status,
    text: async function () { return text; },
    json: async function () { return JSON.parse(text); }
  };
}

test('公告与门户规范化函数正确转换字段并脱敏个人身份', function () {
  const col = normalizeNoticeColumn({
    LMDM: 'COL1',
    LMMC: '校园公告',
    LMMC_YW: 'Campus Notice',
    ZTMS: '摘要',
    LLQX: 'JZG,XS',
    PX: '1'
  });
  assert.deepEqual(col, {
    id: 'COL1',
    name: '校园公告',
    nameEn: 'Campus Notice',
    description: '摘要',
    audience: 'JZG,XS',
    order: 1
  });

  const item = normalizeNoticeItem({
    GGDM: 'G1',
    GGBT: '关于开放时间调整的通知',
    GGZY: '摘要内容',
    LMDM: 'COL1',
    LMDM_DISPLAY: '校园公告',
    FBBM: '教育服务中心',
    FBR: '0985',
    FBRXM: '张老师',
    FBSJ: '2026-11-19 09:54:06',
    YXSJ: '',
    SFYD: '0',
    SFZD: '1',
    PCURL: 'https://i.cuc.edu.cn/pc',
    YDURL: 'https://i.cuc.edu.cn/yd',
    FJ: 'F1,F2',
    FILE_NAME: 'a.pdf,b.docx'
  });
  assert.equal(item.id, 'G1');
  assert.equal(item.read, false);
  assert.equal(item.pinned, true);
  assert.deepEqual(item.attachments, [
    { id: 'F1', name: 'a.pdf' },
    { id: 'F2', name: 'b.docx' }
  ]);

  const detail = normalizeNoticeDetail({
    GG_DATA: {
      GGDM: 'G1',
      GGBT: '关于开放时间调整的通知',
      LMDM: 'COL1',
      FBBM_DISPLAY: '教育服务中心',
      FBR: '0985',
      FBRXM: '张老师',
      FBSJ: '2026-11-19 09:54:06',
      TXFS_DISPLAY: '门户, 中传APP, 企业微信',
      YDS: '5988',
      GGNR: '<p>第一段</p><p>第二段&nbsp;内容</p>',
      FJ: 'F1',
      FILE_NAME: '说明.pdf'
    }
  });
  assert.equal(detail.readCount, 5988);
  assert.deepEqual(detail.channels, ['门户', '中传APP', '企业微信']);
  assert.equal(detail.content, '第一段\n第二段 内容');
  assert.deepEqual(detail.attachments, [{ id: 'F1', name: '说明.pdf' }]);

  const courseTodo = normalizePortalCourseTodo({
    id: 1260780,
    course_id: 186918,
    course_code: '202620271',
    course_name: '线性代数',
    title: '4-1',
    type: 'homework',
    end_time: '2026-11-29T16:00:00Z',
    url: 'https://courses.cuc.edu.cn/1',
    h5_url: 'https://mobile.courses.cuc.edu.cn/1'
  });
  assert.equal(courseTodo.id, '1260780');
  assert.equal(courseTodo.courseId, 186918);
  assert.equal(courseTodo.title, '4-1');

  const adminTodo = normalizePortalAdminTodo({
    wid: 'T1',
    taskName: '请假审批',
    systemName: '学工系统',
    createTime: '2026-11-20',
    status: '待审批',
    pcUrl: 'https://i.cuc.edu.cn/task/1'
  });
  assert.deepEqual(adminTodo, {
    id: 'T1',
    title: '请假审批',
    source: '学工系统',
    time: '2026-11-20',
    status: '待审批',
    url: 'https://i.cuc.edu.cn/task/1'
  });

  const schedule = normalizePortalSchedule({
    lessonConfig: [{ lessonCode: '1', lessonStartTime: '08:00', lessonEndTime: '08:50' }],
    datas: { '2026-11-26': [{ courseName: '线性代数', classroom: '一教104', teacher: '李老师', lessonCode: '1-2' }] }
  });
  assert.deepEqual(schedule.lessonConfig, [{ code: '1', startTime: '08:00', endTime: '08:50' }]);
  assert.equal(schedule.dates['2026-11-26'][0].title, '线性代数');

  privacy.setRaw(false);
  const profile = normalizePortalProfile({
    userAccount: '209999999999',
    userName: '张三',
    phone: '13800000000',
    email: 'zhangsan@cuc.edu.cn',
    categoryName: '学生',
    deptName: '学生/本科生',
    enterSchoolDate: '2026-09-01',
    lifeCycle: 'NORMAL',
    orgs: ['某学院']
  }, {
    stuRegistrationWid: 'REG1',
    personalInfo: { isDisplay: true, infoList: [{ title: '手机号', value: '13800000000' }] }
  });
  assert.equal(profile.account, '2099******99');
  assert.equal(profile.name, '张*');
  assert.equal(profile.phone, '138****0000');
  assert.equal(profile.email, 'zh***@cuc.edu.cn');
  assert.equal(profile.registrationWid, 'REG1');
  assert.equal(profile.personalInfo.infoList[0].value, '138****0000');

  const svc = normalizePortalService({
    appId: '100',
    appName: '教务系统',
    appUrl: 'https://bkjw.cuc.edu.cn'
  }, '业务系统');
  assert.equal(svc.name, '教务系统');
  assert.equal(svc.category, '业务系统');

  const hotline = normalizePortalHotline({
    config: JSON.stringify(JSON.stringify({
      phoneUrl: 'https://www.cuc.edu.cn/phone.htm',
      safetyUrl: 'https://security.cuc.edu.cn/'
    }))
  });
  assert.deepEqual(hotline, {
    phoneUrl: 'https://www.cuc.edu.cn/phone.htm',
    safetyUrl: 'https://security.cuc.edu.cn/'
  });
});

test('PortalClient 支持公告分页过滤、详情会话重试、卡片聚合与服务去重', async function () {
  let portalAuthed = false;
  let noticeAuthed = false;
  let noticeDetailCalls = 0;

  const mockHttp = {
    getPage: async function (url) {
      if (url.indexOf('lwPsTzggApp') !== -1) {
        noticeAuthed = true;
        return { url: 'https://i.cuc.edu.cn/qljggfw/sys/lwPsTzggApp/index.do', html: '<html>ok</html>' };
      }
      portalAuthed = true;
      return { url: 'https://i.cuc.edu.cn/Newstudent-portal/index.html', html: '<html>portal</html>' };
    },
    request: async function (url, opts) {
      if (url.endsWith('/getLoginUser')) {
        return mockResponse(200, {
          errcode: '0',
          data: portalAuthed ? {
            userAccount: '209999999999',
            userName: '张三',
            categoryName: '学生',
            deptName: '计算机学院'
          } : null
        });
      }
      if (url.indexOf('/getColumnList.do') !== -1) {
        assert.match(url, /encoid=MjA5OTk5OTk5OTk5/);
        return mockResponse(200, {
          code: '0',
          data: [
            { LMDM: 'COL_CAMPUS', LMMC: '校园公告', PX: '1' },
            { LMDM: 'COL_EDU', LMMC: '教务通知', PX: '2' }
          ]
        });
      }
      if (url.indexOf('/getNoticeListByColumnId.do') !== -1) {
        return mockResponse(200, {
          code: '0',
          totalCount: 2,
          totalPage: 1,
          data: [
            { GGDM: 'N1', GGBT: '图书馆闭馆通知', GGZY: '本周六闭馆', LMDM: 'COL_CAMPUS', LMDM_DISPLAY: '校园公告', FBBM: '图书馆', FBSJ: '2026-11-20', SFYD: '0', SFZD: '0' },
            { GGDM: 'N2', GGBT: '教务选课提醒', GGZY: '按时选课', LMDM: 'COL_EDU', LMDM_DISPLAY: '教务通知', FBBM: '教务处', FBSJ: '2026-11-19', SFYD: '1', SFZD: '1' }
          ]
        });
      }
      if (url.indexOf('/loadNoticeDetailInfo.do') !== -1) {
        noticeDetailCalls++;
        if (noticeDetailCalls === 1) {
          return mockResponse(200, '<html><title>登录</title></html>');
        }
        assert.equal(noticeAuthed, true);
        return mockResponse(200, {
          code: '0',
          data: {
            GG_DATA: {
              GGDM: 'N1',
              GGBT: '图书馆闭馆通知',
              FBBM_DISPLAY: '图书馆',
              FBSJ: '2026-11-20',
              TXFS_DISPLAY: '门户',
              YDS: '42',
              GGNR: '<p>正文内容</p>'
            }
          }
        });
      }
      if (url.indexOf('/execCardMethod/') !== -1) {
        const body = JSON.parse(opts.body);
        if (body.cardWid === '3975554421158002') {
          return mockResponse(200, { errcode: '0', data: null });
        }
        if (body.cardWid === '7693985190950889') {
          return mockResponse(200, { errcode: '0', data: [{ id: 'A1', title: '用章申请', appName: 'OA' }] });
        }
        if (body.cardId === 'CUS_CARD_COURSES') {
          return mockResponse(200, {
            errcode: '0',
            data: JSON.stringify({
              todos: [{ id: 99, course_id: 10, course_name: '高数', title: '作业1', type: 'homework', end_time: '2026-12-01T00:00:00Z' }]
            })
          });
        }
        if (body.cardId === 'CUS_CARD_CUC_TODAYCOURSE') {
          return mockResponse(200, {
            errcode: '0',
            data: { lessonConfig: [{ lessonCode: '1', lessonStartTime: '08:00', lessonEndTime: '08:50' }], datas: {} }
          });
        }
        if (body.cardId === 'CUS_CARD_CUC_PERSONALDATA') {
          return mockResponse(200, { errcode: '0', data: { stuRegistrationWid: 'REG9' } });
        }
        if (body.cardId === 'CUS_CARD_CUC_HOTLINE') {
          return mockResponse(200, { errcode: '0', data: { config: JSON.stringify({ phoneUrl: 'https://cuc.edu.cn/p', safetyUrl: 'https://security.cuc.edu.cn' }) } });
        }
        if (body.cardWid === '7046215954091439') {
          return mockResponse(200, {
            errcode: '0',
            data: {
              classifyData: [{ typeId: 'C1', typeName: '常用系统' }],
              appData: [
                { serviceId: 'S1', serviceName: '本科教务', typeId: 'C1', url: 'https://bkjw.cuc.edu.cn' },
                { serviceId: 'S2', serviceName: '校园网自助', typeId: 'C1', url: 'https://inet.cuc.edu.cn' }
              ]
            }
          });
        }
        if (body.cardWid === '5949200134181549') {
          return mockResponse(200, {
            errcode: '0',
            data: {
              classifyData: [{ typeId: 'C1', typeName: '常用系统' }],
              appData: [
                { serviceId: 'S1', serviceName: '本科教务', typeId: 'C1', url: 'https://bkjw.cuc.edu.cn' }
              ]
            }
          });
        }
        return mockResponse(200, { errcode: '0', data: {} });
      }
      throw new Error('Unexpected URL: ' + url);
    }
  };

  let onLoginCalls = 0;
  const client = new PortalClient({
    http: mockHttp,
    onLogin: function () { onLoginCalls++; }
  });

  const col = await client.resolveNoticeColumn('教务');
  assert.equal(col.id, 'COL_EDU');
  assert.equal(onLoginCalls, 1);

  const filtered = await client.notices({ search: '图书馆', unread: true, page: 1, size: 10 });
  assert.equal(filtered.total, 1);
  assert.equal(filtered.items[0].id, 'N1');

  const detail = await client.noticeDetail('N1');
  assert.equal(noticeDetailCalls, 2);
  assert.equal(detail.content, '正文内容');

  const todos = await client.todos();
  assert.equal(todos.totalCount, 2);
  assert.equal(todos.admin.count, 1);
  assert.equal(todos.course.count, 1);

  const services = await client.services({ search: '教务' });
  assert.equal(services.total, 1);
  assert.equal(services.items[0].name, '本科教务');
  assert.equal(services.hotline.phoneUrl, 'https://cuc.edu.cn/p');

  const summary = await client.summary();
  assert.equal(summary.profile.registrationWid, 'REG9');
  assert.equal(summary.schedule.lessonConfig.length, 1);
  assert.equal(summary.notices.items.length, 2);
});
