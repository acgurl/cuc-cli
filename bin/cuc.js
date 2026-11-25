#!/usr/bin/env node
'use strict';

const { main } = require('../src/cli');

main(process.argv.slice(2)).catch(function (error) {
  process.stderr.write('命令行异常：' + (error && error.stack ? error.stack : String(error)) + '\n');
  process.exitCode = 1;
});
