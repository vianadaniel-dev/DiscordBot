const { spawn } = require('node:child_process');
const config = require('../config/env');
const { redactSecrets } = require('../utils/security');

const MAX_OUTPUT_BYTES = 100 * 1024;

function buildSanitizedEnv() {
  const env = { ...process.env };
  // Avoid unnecessarily exposing the Discord bot token to the subprocess environment
  delete env.DISCORD_TOKEN;
  return env;
}

function runAgy(prompt) {
  return new Promise((resolve, reject) => {
    const child = spawn(config.agy.bin, ['-p', prompt], {
      cwd: config.ROOT_DIR,
      env: buildSanitizedEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, config.agy.timeoutMs);

    child.stdout.on('data', (chunk) => {
      if (stdout.length < MAX_OUTPUT_BYTES) {
        stdout += chunk.toString('utf8');
      }
    });

    child.stderr.on('data', (chunk) => {
      if (stderr.length < MAX_OUTPUT_BYTES) {
        stderr += chunk.toString('utf8');
      }
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error(`agy timed out after ${config.agy.timeoutMs}ms`));
        return;
      }
      if (code !== 0) {
        reject(
          new Error(`agy exited with code ${code}: ${redactSecrets(stderr.trim()) || 'no stderr'}`)
        );
        return;
      }
      resolve(redactSecrets(stdout.trim()));
    });
  });
}

module.exports = {
  runAgy,
};
