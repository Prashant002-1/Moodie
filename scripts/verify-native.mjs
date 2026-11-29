// Runs the iPhone core's tests, including the live ones, against the disposable preview API and its sample
// community. No simulator and no Xcode: the core is plain Swift and also builds on Linux.
//   npm run test:native
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const api = spawn(process.execPath, ['--import', 'tsx', 'ios/scripts/start-fixture.ts'], { cwd: root, env: { ...process.env, MOODIE_SAMPLE_WORLD: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
const ready = new Promise((resolve, reject) => {
  api.stdout.on('data', chunk => { if (String(chunk).includes('Native QA API ready')) resolve(); });
  api.on('exit', code => reject(new Error(`The preview API stopped (${code}). Is port 3101 in use?`)));
  setTimeout(() => reject(new Error('The preview API did not start in time.')), 90_000);
});
let code = 1;
try {
  await ready;
  code = await new Promise(resolve => {
    const tests = spawn('swift', ['test', '--package-path', 'ios/MoodieCore'], { cwd: root, env: { ...process.env, MOODIE_PREVIEW_API: 'http://127.0.0.1:3101/api' }, stdio: 'inherit' });
    tests.on('error', error => { console.error(`swift could not be started: ${error.message}`); resolve(1); });
    tests.on('exit', resolve);
  });
} catch (error) { console.error(error.message); }
finally { api.kill('SIGTERM'); }
process.exit(code ?? 1);
