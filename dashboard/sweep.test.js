// Tiny offline sanity check for the dashboard payload shape.
// Run with: node dashboard/sweep.test.js (exits non-zero on a bad shape).
var assert = require('assert');
var path = require('path');
var fs = require('fs');
var dir = __dirname;
var src = fs.readFileSync(path.join(dir, 'data.js'), 'utf8');
assert(src.indexOf('window.BOARD') !== -1, 'data.js must set window.BOARD');
assert(src.indexOf('summary') !== -1, 'data.js must carry a summary');
assert(src.indexOf('rankings') !== -1, 'data.js must carry rankings');
console.log('dashboard payload shape ok');
