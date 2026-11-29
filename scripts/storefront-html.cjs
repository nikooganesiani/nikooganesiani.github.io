const fs = require('node:fs');
const { gunzipSync, gzipSync } = require('node:zlib');

function readHtml(file) {
  return file.endsWith('.gz') ? gunzipSync(fs.readFileSync(file)).toString('utf8') : fs.readFileSync(file, 'utf8');
}

function writeHtml(file, html) {
  fs.writeFileSync(file, file.endsWith('.gz') ? gzipSync(html) : html);
}

module.exports = { readHtml, writeHtml };
