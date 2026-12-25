'use strict';

const { htmlToText } = require('../util');
const { numberOrNull } = require('./common');

module.exports = Object.assign(
  {},
  require('./card'),
  require('./timetable'),
  require('./activity'),
  require('./message'),
  require('./visitor'),
  require('./library'),
  require('./academic'),
  require('./lms'),
  require('./classroom'),
  require('./inet'),
  require('./mail'),
  require('./portal'),
  require('./identity-qrcode'),
  {
    numberOrNull: numberOrNull,
    htmlToText: htmlToText
  }
);
