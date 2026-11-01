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
  {
    numberOrNull: numberOrNull,
    htmlToText: htmlToText
  }
);
