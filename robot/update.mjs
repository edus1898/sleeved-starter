// Starts the price robot in a collection copied from the starter (there it is robot/update.mjs).
// Every night it fetches the newest robot from the starter page, so a fix reaches every copy by
// itself. If that one cannot be fetched, is incomplete or fails, the robot that came with the copy
// (robot.mjs, next to this file) does the work instead. This file never updates itself: keep it small.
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
const LIMIT = 8 * 60000; // a normal night takes 2 to 4 minutes, and GitHub stops everything after 15

const log = (...a) => console.log('[start]', ...a);
const mark = (text) => createHash('sha256').update(text).digest('hex').slice(0, 7);
const run = (file) => spawnSync(process.execPath, [file], { stdio: 'inherit', timeout: LIMIT }).status === 0;

async function fetchNewest(folder) {
  const res = await fetch(NEWEST, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`the starter page answered ${res.status}`);
  const text = await res.text();
  if (!text.startsWith(FIRST) || !text.trimEnd().endsWith(LAST)) throw new Error('the file is not complete');
  const file = path.join(folder, 'robot.mjs');
  fs.writeFileSync(file, text);
  if (spawnSync(process.execPath, ['--check', file]).status !== 0) throw new Error('the file cannot run');
  return { file, name: mark(text) };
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
  done = run(newest.file);
  if (!done) {
    log('the newest robot failed, using the one that came with this collection');
    fs.rmSync(HISTORY, { recursive: true, force: true });
    if (had) fs.cpSync(saved, HISTORY, { recursive: true });
  }
} catch (e) {
  log(`newest robot not used: ${e.message}. Using the one that came with this collection`);
}
if (!done) {
  log(`own robot ${mark(fs.readFileSync(OWN, 'utf8'))}`);
  done = run(OWN);
}
fs.rmSync(folder, { recursive: true, force: true });
if (!done) process.exitCode = 1;
