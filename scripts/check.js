'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? files(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
}
let failed = false;
for (const file of [...files('src'), ...files('test'), ...files('scripts'), 'electron-builder.config.cjs'].filter(f => /\.(?:c?js)$/.test(f))) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) { process.stderr.write(result.stderr); failed = true; }
}
if (failed) process.exit(1);
console.log('All JavaScript files passed syntax checks.');
