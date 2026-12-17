const { spawn } = require('node:child_process');
const config = require('../config/env');

function runAgy(prompt) {
  return new Promise((resolve, reject) => {
    const child = spawn(config.agy.bin, ['-p', prompt], {
      cwd: config.ROOT_DIR,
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
      stdout += chunk.toString('utf8');
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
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
        reject(new Error(`agy exited with code ${code}: ${stderr.trim() || 'no stderr'}`));
        return;
      }
      resolve(stdout.trim());
    });
  });
}

module.exports = {
  runAgy,
};
