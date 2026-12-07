'use strict';

const fs = require('node:fs');
const path = require('node:path');

function releaseVersion(base, runNumber) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(base);
  const run = Number(runNumber);
  if (!match || !Number.isSafeInteger(run) || run < 1 || !Number.isSafeInteger(Number(match[3]) + run)) throw new Error('Use a stable package version and a positive GitHub run number.');
  return `${match[1]}.${match[2]}.${Number(match[3]) + run}`;
}

if (require.main === module) {
  try {
    const root = path.join(__dirname, '..');
    const file = path.join(root, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
    const version = releaseVersion(pkg.version, process.env.GITHUB_RUN_NUMBER);
    pkg.version = version;
    fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
    const lockFile = path.join(root, 'package-lock.json');
    if (fs.existsSync(lockFile)) {
      const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
      lock.version = version;
      if (lock.packages?.['']) lock.packages[''].version = version;
      fs.writeFileSync(lockFile, JSON.stringify(lock, null, 2) + '\n');
    }
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`);
    console.log(`Release version: ${version}`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}

module.exports = { releaseVersion };
