// Offline sanity check for the game sweep constants.
// Run with: node game/sweep.test.js (exits non-zero on a mismatch).
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
assert(html.indexOf('sweepSteps: 360') !== -1, 'index.html must boot sweepSteps 360');
var js = fs.readFileSync(path.join(__dirname, 'game.js'), 'utf8');
assert(js.indexOf('RADAR_CONFIG') !== -1, 'game.js must read RADAR_CONFIG');
console.log('game sweep constants ok');
