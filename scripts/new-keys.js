'use strict';
// npm run keys
// Makes an admin key and a secret on this computer and writes the config file of the function.
// The admin key is printed once. Only its hash is stored.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function newKeys() {
  const adminKey = crypto.randomBytes(32).toString('hex');
  return {
    adminKey,
    env: {
      ADMIN_KEY_HASH: crypto.createHash('sha256').update(adminKey).digest('hex'),
      ADDRESS_SECRET: crypto.randomBytes(32).toString('hex'),
    },
  };
}

if (require.main === module) {
  const folder = path.join(__dirname, '..', 'functions', 'board_api');
  const file = path.join(folder, 'catalyst-config.json');
  if (fs.existsSync(file)) {
    console.error(`Already there, nothing changed:\n${file}`);
    process.exitCode = 1;
  } else {
    const { adminKey, env } = newKeys();
    const config = JSON.parse(fs.readFileSync(path.join(folder, 'catalyst-config.example.json'), 'utf8'));
    Object.assign(config.deployment.env_variables, env);
    fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    console.log(`Written:\n${file}\n\nAdmin key for moderation. Keep it somewhere safe, it is not stored:\n${adminKey}`);
  }
}

module.exports = { newKeys };
