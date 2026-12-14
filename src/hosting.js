const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { promisify } = require('util');
const AdmZip = require('adm-zip');
const { db, decrypt } = require('./db');

const run = promisify(execFile);
const procs = new Map(); // subId -> { child, restarts, stopped }

const api = (p, token, opts = {}) =>
  fetch(`https://discord.com/api/v10${p}`, {
    ...opts,
    headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });

// بورت خاص لكل بوت مستضاف (يبدأ من BOTS_PORT_START، افتراضي 4000) ولا يتكرر ولا يتعارض مع بورت بوت المتجر
function allocPort() {
  const used = new Set(db.prepare("SELECT port FROM subscriptions WHERE port IS NOT NULL AND status!='deleted'").all().map((r) => r.port));
  used.add(Number(process.env.PORT) || 3000);
  let p = Number(process.env.BOTS_PORT_START) || 4000;
  while (used.has(p)) p++;
  return p;
}
function ensurePort(sub) {
  if (!sub.port) {
    sub.port = allocPort();
    db.prepare('UPDATE subscriptions SET port=? WHERE id=?').run(sub.port, sub.id);
  }
  return sub.port;
}

// يكتب التوكن والسيرفر والبورت (وحالة البوت) داخل مجلد البوت
function writeEnv(sub, token) {
  fs.writeFileSync(path.join(sub.dir, '.env'), `TOKEN=${token}\nDISCORD_TOKEN=${token}\nBOT_TOKEN=${token}\nGUILD_ID=${sub.guild_id}\nPORT=${sub.port}\n`);
  fs.writeFileSync(path.join(sub.dir, 'config.json'), JSON.stringify({ token, guildId: sub.guild_id, port: sub.port }, null, 2));
  if (sub.status_json) fs.writeFileSync(path.join(sub.dir, '.norv-presence.json'), sub.status_json);
}

// يحفظ حالة البوت (يبث/يلعب...) ويطبقها بدون إعادة تشغيل
function setPresence(sub, cfg) {
  const json = JSON.stringify(cfg);
  db.prepare('UPDATE subscriptions SET status_json=? WHERE id=?').run(json, sub.id);
  if (sub.dir) fs.writeFileSync(path.join(sub.dir, '.norv-presence.json'), json);
}

// يجهز ملفات البوت للعميل داخل data/bots/<id>. keep=true يحدّث الملفات فوق القديمة بدون مسح بيانات العميل
async function deploy(sub, service, token, keep = false) {
  ensurePort(sub);
  const dir = path.join('data', 'bots', String(sub.id));
  if (!keep) fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const src = service.file_path;
  if (!src || !fs.existsSync(src)) throw new Error('ملف البوت غير موجود لهذي الخدمة');
  if (src.endsWith('.zip')) new AdmZip(src).extractAllTo(dir, true);
  else fs.copyFileSync(src, path.join(dir, 'index.js'));
  // لو الملف داخل مجلد واحد، نستخدم المجلد
  let root = dir;
  const items = fs.readdirSync(dir).filter((x) => !x.startsWith('.') && x !== 'out.log');
  if (items.length === 1 && fs.statSync(path.join(dir, items[0])).isDirectory()) root = path.join(dir, items[0]);
  const fresh = db.prepare('SELECT * FROM subscriptions WHERE id=?').get(sub.id) || sub;
  writeEnv({ ...fresh, dir: root, port: sub.port, guild_id: sub.guild_id }, token);
  if (fs.existsSync(path.join(root, 'package.json'))) {
    await run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: root, timeout: 240000 });
  }
  db.prepare('UPDATE subscriptions SET dir=? WHERE id=?').run(root, sub.id);
  return root;
}

function entryOf(dir) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    if (pkg.main) return pkg.main;
  } catch {}
  return 'index.js';
}

function start(subId) {
  const sub = db.prepare('SELECT * FROM subscriptions WHERE id=?').get(subId);
  if (!sub || !sub.dir || procs.get(subId)?.child) return false;
  ensurePort(sub);
  const token = decrypt(sub.token_enc);
  const out = fs.openSync(path.join(sub.dir, 'out.log'), 'a');
  const state = procs.get(subId) || { restarts: 0 };
  state.stopped = false;
  const child = spawn(process.execPath, ['--require', path.resolve(__dirname, 'presence-preload.js'), entryOf(sub.dir)], {
    cwd: sub.dir,
    // نعطي البوت فقط المتغيرات اللي يحتاجها، بدون توكن بوت المتجر
    env: { PATH: process.env.PATH, NODE_ENV: 'production', TOKEN: token, DISCORD_TOKEN: token, BOT_TOKEN: token, GUILD_ID: sub.guild_id, PORT: String(sub.port), NORV_PRESENCE_FILE: path.resolve(sub.dir, '.norv-presence.json') },
    stdio: ['ignore', out, out],
  });
  state.child = child;
  procs.set(subId, state);
  db.prepare('UPDATE subscriptions SET last_start=? WHERE id=?').run(Date.now(), subId);
  child.on('exit', () => {
    if (state.child !== child) return; // تم إيقافه أو استبداله بنسخة جديدة
    state.child = null;
    const cur = db.prepare('SELECT status FROM subscriptions WHERE id=?').get(subId);
    if (!state.stopped && cur?.status === 'active' && state.restarts < 5) {
      state.restarts++;
      setTimeout(() => start(subId), 5000 * state.restarts);
    }
  });
  setTimeout(() => { if (state.child) state.restarts = 0; }, 60000);
  return true;
}

function stop(subId) {
  const s = procs.get(subId);
  if (!s) return;
  s.stopped = true;
  s.child?.kill('SIGTERM');
  s.child = null;
}

// إعادة تشغيل مع انتظار بسيط عشان البورت يتحرر
async function restart(subId) {
  stop(subId);
  await new Promise((r) => setTimeout(r, 1500));
  return start(subId);
}

const isRunning = (subId) => !!procs.get(subId)?.child;

function remove(sub) {
  stop(sub.id);
  if (sub.dir) fs.rmSync(path.join('data', 'bots', String(sub.id)), { recursive: true, force: true });
}

function startAll() {
  for (const s of db.prepare("SELECT id FROM subscriptions WHERE status='active'").all()) start(s.id);
}

module.exports = { api, deploy, writeEnv, setPresence, start, stop, restart, isRunning, remove, startAll };
