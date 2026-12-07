'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseRepository } = require('./update-config');

try {
  const { owner, repo } = parseRepository(process.argv[2]);
  const file = path.join(__dirname, '..', 'package.json');
  const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
  pkg.repository = { type: 'git', url: `https://github.com/${owner}/${repo}.git` };
  fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
  console.log(`Nudge will check public releases at https://github.com/${owner}/${repo}`);
  console.log('Run npm install, then commit and push your source to that repository.');
  console.log('Install the first updater-enabled release on each computer once.');
  console.log('macOS updates require signed builds; see UPDATE_SETUP.md for the one-time GitHub secrets setup.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
