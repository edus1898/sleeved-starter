// Starts the price robot in a collection copied from the starter (there it is robot/update.mjs).
// Every night it fetches the newest robot from the starter page, so a fix reaches every copy by
// itself. If that one cannot be fetched, is incomplete or fails, the robot that came with the copy
// (robot.mjs, next to this file) does the work instead. This file never updates itself: keep it small.
//
// Who wants to decide which robot runs puts its fingerprint (sha256 of robot.mjs) in the secret or variable
// ROBOT_SHA256: then only that one is taken from the starter page, and any other is left out.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const NEWEST = process.env.ROBOT_URL || 'https://raw.githubusercontent.com/edus1898/sleeved-starter/main/robot/robot.mjs';
const OWN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'robot.mjs');
const ROOT = process.env.DATA_DIR || '.';
const HISTORY = path.join(ROOT, 'history');
const FIRST = '// sleeved price robot', LAST = '// end of the robot'; // build.mjs writes these two lines
// One clock for both, because GitHub stops everything after 15 minutes. A normal night takes 2 to 4. Each robot is told
// until when it may work (ROBOT_DEADLINE) and saves what it has shortly before; only one that hangs is stopped.
const MINUTE = +process.env.ROBOT_MINUTE || 60000, BEGAN = Date.now(), FOR_NEWEST = BEGAN + 9 * MINUTE, FOR_ALL = BEGAN + 13.5 * MINUTE;
const WANTED = (process.env.ROBOT_SHA256 || '').trim().toLowerCase();

const log = (...a) => console.log('[start]', ...a);
const warn = (text) => { log(text); if (process.env.GITHUB_STEP_SUMMARY) try { fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ⚠️ ${text}\n\n`); } catch { /* only a note */ } };
const mark = (text) => createHash('sha256').update(text).digest('hex');
// The robot gets what it knows by name, and nothing else this computer may hold in its settings. A new setting of the robot goes here too.
const NEEDED = /^(?:PATH|HOME|TMPDIR|TZ|DATA_DIR|(?:ROBOT|GITHUB|TELEGRAM|VAPID)_\w+|CARDTRADER_TOKEN|DISCORD_WEBHOOK|(?:CT|CM|TCGCSV|APP)_BASE|REPORT_WEEKDAY|CATALOG_ENRICH)$/;
const SETTINGS = Object.fromEntries(Object.entries(process.env).filter(([k]) => NEEDED.test(k)));
const run = (file, until, more = {}) => spawnSync(process.execPath, [file], { stdio: 'inherit', timeout: Math.max(1, until - Date.now()), killSignal: 'SIGKILL', env: { ...SETTINGS, ROBOT_DEADLINE: String(until), ...more } }).status === 0;

async function fetchNewest(folder) {
  const res = await fetch(NEWEST, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`the starter page answered ${res.status}`);
  const text = await res.text();
  if (!text.startsWith(FIRST) || !text.trimEnd().endsWith(LAST)) throw new Error('the file is not complete');
  if (WANTED && mark(text) !== WANTED) throw Object.assign(new Error('its fingerprint is not the one in ROBOT_SHA256'), { loud: true });
  const file = path.join(folder, 'robot.mjs');
  fs.writeFileSync(file, text);
  if (spawnSync(process.execPath, ['--check', file], { env: SETTINGS }).status !== 0) throw new Error('the file cannot run');
  return { file, name: mark(text).slice(0, 7) };
}

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sleeved-robot-'));
let done = false;
try {
  const newest = await fetchNewest(folder);
  log(`newest robot ${newest.name}`);
  // Prices of past nights are put back if the newest robot stops halfway.
  const saved = path.join(folder, 'history');
  const had = fs.existsSync(HISTORY);
  if (had) fs.cpSync(HISTORY, saved, { recursive: true });
  done = run(newest.file, FOR_NEWEST, WANTED ? {} : { ROBOT_UNCHECKED: '1' });
  if (!done) {
    log('the newest robot failed, using the one that came with this collection');
    fs.rmSync(HISTORY, { recursive: true, force: true });
    if (had) fs.cpSync(saved, HISTORY, { recursive: true });
  }
} catch (e) {
  (e.loud ? warn : log)(`newest robot not used: ${e.message}. Using the one that came with this collection`);
}
if (!done) {
  log(`own robot ${mark(fs.readFileSync(OWN, 'utf8')).slice(0, 7)}`);
  done = run(OWN, FOR_ALL);
}
fs.rmSync(folder, { recursive: true, force: true });
if (!done) process.exitCode = 1;
