'use strict';

function parseRepository(value) {
  if (typeof value !== 'string') throw new Error('Enter a GitHub repository URL or owner/repository.');
  const cleaned = value.trim().replace(/^git\+/, '').replace(/\.git$/, '').replace(/\/$/, '');
  const match = /^(?:https:\/\/github\.com\/)?([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38}))\/([a-zA-Z0-9_.-]+)$/.exec(cleaned);
  if (!match || match[2] === '.' || match[2] === '..') throw new Error('Use a GitHub URL like https://github.com/your-name/nudge.');
  return { owner: match[1], repo: match[2] };
}

module.exports = { parseRepository };
