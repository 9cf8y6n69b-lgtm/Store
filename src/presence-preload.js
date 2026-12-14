// يُحمَّل قبل ملف بوت العميل (node --require). يطبق حالة البوت من ملف .norv-presence.json
// بدون ما تغير كود البوت، ويلتقط التغييرات الجديدة كل 5 ثواني بدون إعادة تشغيل.
// ملاحظة: يشتغل مع البوتات اللي تستخدم require('discord.js') (CommonJS).
const Module = require('module');
const fs = require('fs');
const file = process.env.NORV_PRESENCE_FILE;

if (file) {
  const TYPES = { playing: 0, streaming: 1, listening: 2, watching: 3, competing: 5 };
  const clients = new Set();
  const apply = () => {
    let cfg;
    try { cfg = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return; }
    for (const c of clients) {
      if (!c.user) continue;
      try {
        c.user.setPresence({
          status: cfg.status || 'online',
          activities: cfg.text ? [{ name: cfg.text, type: TYPES[cfg.type] ?? 0, url: cfg.type === 'streaming' ? cfg.url || 'https://www.twitch.tv/norvstore' : undefined }] : [],
        });
      } catch {}
    }
  };
  const orig = Module._load;
  Module._load = function (request) {
    const m = orig.apply(this, arguments);
    if (request === 'discord.js' && m && m.Client && !m.Client.__norv) {
      m.Client.__norv = true;
      const login = m.Client.prototype.login;
      m.Client.prototype.login = function (...a) {
        clients.add(this);
        const go = () => setTimeout(apply, 3000); // بعد ما يخلص البوت إعداد حالته
        this.once('ready', go);
        this.once('clientReady', go);
        return login.apply(this, a);
      };
    }
    return m;
  };
  let mt = 0;
  setInterval(() => {
    try { const t = fs.statSync(file).mtimeMs; if (t !== mt) { mt = t; apply(); } } catch {}
  }, 5000).unref();
}
