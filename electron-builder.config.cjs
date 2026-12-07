'use strict';

const pkg = require('./package.json');
const { parseRepository } = require('./scripts/update-config');

const repository = process.env.GITHUB_REPOSITORY || (typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url);
const github = repository ? parseRepository(repository) : null;
const release = process.env.NUDGE_RELEASE === 'true';
if (release && !github) throw new Error('Set the GitHub repository before building an update release.');
if (release && process.platform === 'darwin' && !process.env.CSC_LINK) throw new Error('Mac update releases require a Developer ID Application signing certificate. See UPDATE_SETUP.md.');

module.exports = {
  ...pkg.build,
  ...(github ? { publish: [{ provider: 'github', ...github, releaseType: 'draft' }] } : {}),
  ...(release && process.platform === 'darwin' ? { forceCodeSigning: true, mac: { ...pkg.build.mac, notarize: true } } : {})
};
