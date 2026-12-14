const { ButtonStyle: S, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = require('discord.js');
const { db, encrypt, decrypt, getSetting } = require('./db');
const { embed, btn, row, asset, reply, log, isStaff, money, linkBtn, inviteUrl } = require('./utils');
const hosting = require('./hosting');
const tickets = require('./tickets');
const orders = require('./orders');
const E = require('./emojis');

const DAY = 86400000;
const getSub = (id) => db.prepare('SELECT * FROM subscriptions WHERE id=?').get(id);
const pauseMax = () => Number(getSetting('pause_max_days')) || 7;
const ts = (ms, f = 'R') => `<t:${Math.floor(ms / 1000)}:${f}>`;
const input = (id, label, { style = TextInputStyle.Short, required = true, placeholder } = {}) => {
  const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required);
  if (placeholder) t.setPlaceholder(placeholder);
  return new ActionRowBuilder().addComponents(t);
};
const modal = (id, title, ...inputs) => new ModalBuilder().setCustomId(id).setTitle(title).addComponents(...inputs);
const STATUS = { active: 'نشط', paused: 'موقوف مؤقتاً', expired: 'منتهي' };
const OSTATUS = { pending: 'بانتظار الدفع', paid: 'مدفوع', in_progress: 'قيد التنفيذ', setting_up: 'قيد الإعداد', done: 'مكتمل' };
const TYPE = { يلعب: 'playing', يبث: 'streaming', يستمع: 'listening', يشاهد: 'watching', يتنافس: 'competing', playing: 'playing', streaming: 'streaming', listening: 'listening', watching: 'watching', competing: 'competing' };
const PRES = { متصل: 'online', خارج: 'idle', مشغول: 'dnd', مخفي: 'invisible', online: 'online', idle: 'idle', dnd: 'dnd', invisible: 'invisible' };

// ---------- اللوحة ----------
function panel(sub, admin = false) {
  const running = hosting.isRunning(sub.id);
  const paused = sub.status === 'paused';
  const e = embed(`${E('settings')} التحكم باشتراكك #${sub.id}`).setImage('attachment://subscription_banner.png');
  if (admin) e.setDescription(`${E('key')} وضع الإدارة • صاحب الاشتراك: <@${sub.user_id}>\n[رابط السيرفر](https://discord.com/channels/${sub.guild_id}) • [دعوة البوت](${inviteUrl(sub.bot_id, sub.guild_id)})`);
  e.addFields(
    { name: 'البوت', value: sub.bot_name || '-', inline: true },
    { name: 'الحالة', value: `${STATUS[sub.status] || sub.status}${sub.status === 'active' ? (running ? ' (يعمل)' : ' (يبدأ...)') : ''}`, inline: true },
    paused
      ? { name: 'المتبقي (متجمد)', value: `${Math.max(0, Math.ceil((sub.expires_at - (sub.paused_at || Date.now())) / DAY))} يوم • يرجع تلقائي ${ts((sub.paused_at || Date.now()) + pauseMax() * DAY)}`, inline: true }
      : { name: 'ينتهي', value: ts(sub.expires_at), inline: true },
    { name: 'السيرفر', value: `\`${sub.guild_id}\``, inline: true },
    { name: 'البورت', value: `\`${sub.port || '-'}\``, inline: true },
  );
  const x = sub.status === 'expired';
  return {
    embeds: [e],
    files: [asset('subscription_banner.png')],
    components: [
      row(btn(`sb:name:${sub.id}`, 'الاسم', S.Secondary, 'tag').setDisabled(x),
          btn(`sb:avatar:${sub.id}`, 'الصورة', S.Secondary, 'images').setDisabled(x),
          btn(`sb:status:${sub.id}`, 'حالة البوت', S.Secondary, 'sparkle').setDisabled(x),
          btn(`sb:server:${sub.id}`, 'تغيير السيرفر', S.Secondary, 'server').setDisabled(x)),
      row(paused ? btn(`sb:resume:${sub.id}`, 'تشغيل', S.Secondary, 'speed') : btn(`sb:pause:${sub.id}`, 'إيقاف مؤقت', S.Secondary, 'clock').setDisabled(x),
          btn(`sb:update:${sub.id}`, 'تحديث البوت', S.Secondary, 'download').setDisabled(x),
          btn(`sb:details:${sub.id}`, 'التفاصيل', S.Secondary, 'info'),
          btn(`sb:orders:${sub.id}`, 'الطلبات السابقة', S.Secondary, 'receipt')),
      row(...(admin ? [btn(`sb:extend:${sub.id}`, 'تمديد', S.Secondary, 'calendar'), btn(`sb:invite:${sub.id}`, 'دعوة للسيرفر', S.Secondary, 'link')] : [btn(`sb:renew:${sub.id}`, 'تجديد', S.Secondary, 'renew')]),
          btn(`sb:delete:${sub.id}`, 'حذف', S.Secondary, 'trash'),
          linkBtn('دعوة البوت', inviteUrl(sub.bot_id, sub.guild_id), 'bot')),
    ],
  };
}

function pickMenu(list, id, title) {
  return {
    embeds: [embed(`${E('server')} ${title}`, 'اختر الاشتراك اللي تبي تتحكم فيه.')],
    components: [row(new StringSelectMenuBuilder().setCustomId(id).setPlaceholder('اختر اشتراك').addOptions(
      list.slice(0, 25).map((s) => ({ label: `#${s.id} ${s.bot_name || 'بوت'}`, value: String(s.id), description: STATUS[s.status] })),
    ))],
  };
}

// لوحة عامة: صورة + زر، والعضو يضغط ويظهر له اشتراكه (أو ماعندك اشتراك)
function panelPayload() {
  return { files: [asset('subscription_banner.png')], components: [row(btn('sb:open', 'التحكم باشتراكك', S.Secondary, 'settings'))] };
}

async function command(i) {
  const list = db.prepare("SELECT * FROM subscriptions WHERE user_id=? AND status!='deleted'").all(i.user.id);
  if (!list.length) return i.reply({ content: 'ماعندك اشتراك.', ephemeral: true });
  if (list.length === 1) return i.reply({ ...panel(list[0]), ephemeral: true });
  return i.reply({ ...pickMenu(list, 'sb:pick', 'اشتراكاتك'), ephemeral: true });
}

// للإدارة: لوحة اشتراك عضو بالايدي
function adminPayload(userId) {
  const list = db.prepare("SELECT * FROM subscriptions WHERE user_id=? AND status!='deleted'").all(userId);
  if (!list.length) return { content: 'هذا العضو ماعنده اشتراكات.' };
  if (list.length === 1) return panel(list[0], true);
  return pickMenu(list, 'sb:pick', `اشتراكات العضو ${userId}`);
}

// للإدارة: قائمة كل الاشتراكات
function listPayload(filter = 'all') {
  const where = filter === 'all' ? "status!='deleted'" : `status='${['active', 'paused', 'expired'].includes(filter) ? filter : 'active'}'`;
  const rows = db.prepare(`SELECT * FROM subscriptions WHERE ${where} ORDER BY id DESC`).all();
  const count = (st) => db.prepare('SELECT COUNT(*) n FROM subscriptions WHERE status=?').get(st).n;
  let text = '';
  let shown = 0;
  for (const s of rows) {
    const line = `**#${s.id}** <@${s.user_id}> • ${s.bot_name || '-'} • ${STATUS[s.status]} • ${s.status === 'paused' ? 'متجمد' : ts(s.expires_at)} • :${s.port || '-'}${s.status === 'active' ? (hosting.isRunning(s.id) ? ' 🟢' : ' 🔴') : ''}\n`;
    if (text.length + line.length > 3800) break;
    text += line; shown++;
  }
  const e = embed(`${E('server')} الاشتراكات (${rows.length})`, text || 'لا يوجد')
    .addFields({ name: 'ملخص', value: `نشط: ${count('active')} • موقوف: ${count('paused')} • منتهي: ${count('expired')}` });
  if (shown < rows.length) e.setFooter({ text: `Norv Store • عرض ${shown} من ${rows.length}` });
  return { embeds: [e] };
}

// ---------- الإيقاف المؤقت (يجمد العداد) ----------
function pauseSub(sub) {
  hosting.stop(sub.id);
  db.prepare("UPDATE subscriptions SET status='paused', paused_at=? WHERE id=?").run(Date.now(), sub.id);
}
function resumeSub(sub, auto = false) {
  const elapsed = sub.paused_at ? Math.min(Date.now() - sub.paused_at, pauseMax() * DAY) : 0;
  db.prepare("UPDATE subscriptions SET status='active', paused_at=NULL, expires_at=? WHERE id=?").run(sub.expires_at + elapsed, sub.id);
  hosting.start(sub.id);
  return auto;
}

// ---------- الإعداد بعد الشراء ----------
async function setup(i, order) {
  if (order.user_id !== i.user.id) return reply(i, { content: 'هذا مو طلبك.' });
  if (order.status !== 'paid') return reply(i, { content: 'الإعداد تم من قبل أو الدفع غير مؤكد.' });
  return i.showModal(modal(`sb:setupModal:${order.id}`, 'إعداد البوت', input('token', 'توكن البوت'), input('guild', 'ايدي السيرفر')));
}

async function verifyBot(token, guild) {
  const me = await hosting.api('/users/@me', token).catch(() => null);
  if (!me?.ok) return { error: 'التوكن غير صحيح، تأكد منه وحاول مرة ثانية.' };
  const bot = await me.json();
  const guilds = await (await hosting.api('/users/@me/guilds?limit=200', token)).json().catch(() => []);
  return { bot, inGuild: Array.isArray(guilds) && guilds.some((g) => g.id === guild) };
}

async function setupSubmit(i, order) {
  await i.deferReply({ ephemeral: true });
  if (order.user_id !== i.user.id || order.status !== 'paid') return i.editReply('الطلب غير متاح للإعداد.');
  const token = i.fields.getTextInputValue('token').trim();
  const guild = i.fields.getTextInputValue('guild').trim();
  if (!/^\d{17,20}$/.test(guild)) return i.editReply('ايدي السيرفر غير صحيح.');
  const v = await verifyBot(token, guild);
  if (v.error) return i.editReply(v.error);
  const bot = v.bot;
  if (db.prepare("SELECT 1 FROM subscriptions WHERE bot_id=? AND status!='deleted'").get(bot.id)) return i.editReply('هذا البوت مسجل في اشتراك ثاني.');

  db.prepare("UPDATE orders SET status='setting_up' WHERE id=?").run(order.id);
  const service = db.prepare('SELECT * FROM services WHERE id=?').get(order.service_id);
  const r = db.prepare('INSERT INTO subscriptions(user_id,order_id,service_id,bot_id,bot_name,token_enc,guild_id,expires_at,created) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(i.user.id, order.id, order.service_id, bot.id, bot.username, encrypt(token), guild, Date.now() + service.duration_days * DAY, Date.now());
  const sub = getSub(r.lastInsertRowid);
  try {
    await i.editReply(`${E('clock')} جاري تجهيز البوت وتشغيله، انتظر شوي...`);
    await hosting.deploy(sub, service, token);
    hosting.start(sub.id);
    db.prepare("UPDATE orders SET status='done', sub_id=? WHERE id=?").run(sub.id, order.id);
    log(i.client, embed('بوت جديد شغال', `<@${i.user.id}> • ${bot.username} • اشتراك #${sub.id}`));
    await i.channel.send({
      content: `<@${i.user.id}>`,
      embeds: [embed(`${E('check_circle')} تم تشغيل بوتك`, `البوت **${bot.username}** شغال.\n${v.inGuild ? '' : 'ادخله لسيرفرك من زر الدعوة تحت.\n'}تتحكم فيه بأمر \`/subscription\`.`)],
      components: [row(linkBtn('دعوة البوت لسيرفرك', inviteUrl(bot.id, guild), 'bot'))],
    });
    return i.editReply(v.inGuild ? 'تم التشغيل بنجاح.' : 'تم التشغيل. ادخل البوت لسيرفرك من رابط الدعوة اللي انرسل في التذكرة.');
  } catch (err) {
    console.error(err);
    hosting.remove(sub);
    db.prepare('DELETE FROM subscriptions WHERE id=?').run(sub.id);
    db.prepare("UPDATE orders SET status='paid' WHERE id=?").run(order.id);
    return i.editReply('صار خطأ أثناء التجهيز. تقدر تحاول مرة ثانية أو تتواصل مع الإدارة.');
  }
}

async function applyRenewal(client, order) {
  const sub = getSub(order.sub_id);
  const service = db.prepare('SELECT * FROM services WHERE id=?').get(order.service_id);
  if (!sub || !service) return;
  const base = Math.max(Date.now(), sub.expires_at);
  db.prepare('UPDATE subscriptions SET expires_at=?, warned=0 WHERE id=?').run(base + service.duration_days * DAY, sub.id);
  if (sub.status === 'expired') {
    db.prepare("UPDATE subscriptions SET status='active' WHERE id=?").run(sub.id);
    hosting.start(sub.id);
  }
}

// ---------- الأزرار والنوافذ ----------
async function handle(i, [action, arg]) {
  if (action === 'open') return command(i);
  if (action === 'setup') return setup(i, db.prepare('SELECT * FROM orders WHERE id=?').get(arg));
  if (action === 'setupModal') return setupSubmit(i, db.prepare('SELECT * FROM orders WHERE id=?').get(arg));

  const id = ['pick', 'renewpick'].includes(action) ? i.values[0] : arg;
  const sub = getSub(id);
  if (!sub || sub.status === 'deleted') return reply(i, { content: 'الاشتراك غير موجود.' });
  if (sub.user_id !== i.user.id && !isStaff(i.member)) return reply(i, { content: 'هذا مو اشتراكك.' });
  const admin = sub.user_id !== i.user.id;
  const token = () => decrypt(sub.token_enc);
  const back = () => i.update(panel(getSub(sub.id), admin));

  switch (action) {
    case 'pick': case 'back': return i.update(panel(sub, admin));
    case 'renewpick': {
      if (!db.prepare('SELECT 1 FROM services WHERE id=? AND active=1').get(sub.service_id)) return reply(i, { content: 'هذي الخدمة ما عادت متوفرة، تواصل مع الإدارة.' });
      const o = orders.newOrder({ userId: i.user.id, serviceId: sub.service_id, channelId: i.channelId, kind: 'renew', subId: sub.id });
      return i.update({ content: '', ...orders.summary(o) });
    }
    case 'name': return i.showModal(modal(`sb:nameModal:${sub.id}`, 'تغيير اسم البوت', input('v', 'الاسم الجديد')));
    case 'avatar': return i.showModal(modal(`sb:avatarModal:${sub.id}`, 'تغيير صورة البوت', input('v', 'رابط الصورة (png/jpg/gif)')));
    case 'nameModal': case 'avatarModal': {
      await i.deferReply({ ephemeral: true });
      const v = i.fields.getTextInputValue('v').trim();
      const body = {};
      if (action === 'nameModal') body.username = v;
      else {
        const res = await fetch(v).catch(() => null);
        const type = res?.headers.get('content-type') || '';
        if (!res?.ok || !/^image\/(png|jpe?g|gif|webp)/.test(type)) return i.editReply('الرابط ما يعطي صورة صحيحة.');
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 8 * 1024 * 1024) return i.editReply('الصورة كبيرة.');
        body.avatar = `data:${type.split(';')[0]};base64,${buf.toString('base64')}`;
      }
      const r = await hosting.api('/users/@me', token(), { method: 'PATCH', body: JSON.stringify(body) });
      if (!r.ok) return i.editReply('ما قدرت أغير، ديسكورد يحدد عدد مرات تغيير الاسم (مرتين بالساعة). حاول بعد شوي.');
      const u = await r.json();
      db.prepare('UPDATE subscriptions SET bot_name=? WHERE id=?').run(u.username, sub.id);
      return i.editReply('تم التغيير بنجاح.');
    }
    case 'status':
      return i.showModal(modal(`sb:statusModal:${sub.id}`, 'حالة البوت',
        input('type', 'النشاط: يبث / يلعب / يستمع / يشاهد / يتنافس', { placeholder: 'يبث' }),
        input('text', 'النص (اكتب - لحذف الحالة)', { placeholder: 'Norv Store' }),
        input('presence', 'الحالة: متصل / خارج / مشغول / مخفي', { required: false, placeholder: 'متصل' }),
        input('url', 'رابط البث (تويتش أو يوتيوب، للبث فقط)', { required: false })));
    case 'statusModal': {
      const type = TYPE[i.fields.getTextInputValue('type').trim().toLowerCase()];
      const text = i.fields.getTextInputValue('text').trim();
      const pr = i.fields.getTextInputValue('presence').trim().toLowerCase();
      const url = i.fields.getTextInputValue('url').trim();
      if (!type) return reply(i, { content: 'نوع النشاط غير صحيح. اكتب: يبث أو يلعب أو يستمع أو يشاهد أو يتنافس.' });
      if (pr && !PRES[pr]) return reply(i, { content: 'الحالة غير صحيحة. اكتب: متصل أو خارج أو مشغول أو مخفي.' });
      if (url && !/^https:\/\/(www\.)?(twitch\.tv|youtube\.com|youtu\.be)\//.test(url)) return reply(i, { content: 'رابط البث لازم يكون تويتش أو يوتيوب.' });
      hosting.setPresence(sub, { type, text: text === '-' ? '' : text, status: PRES[pr] || 'online', url });
      return reply(i, { content: 'تم حفظ حالة البوت، تتطبق خلال ثواني (وإذا ما تغيرت تأكد إن البوت شغال).' });
    }
    case 'server':
      return i.showModal(modal(`sb:serverModal:${sub.id}`, 'تغيير السيرفر', input('guild', 'ايدي السيرفر الجديد')));
    case 'serverModal': {
      await i.deferReply({ ephemeral: true });
      const guild = i.fields.getTextInputValue('guild').trim();
      if (!/^\d{17,20}$/.test(guild)) return i.editReply('ايدي السيرفر غير صحيح.');
      const v = await verifyBot(token(), guild);
      if (v.error) return i.editReply(v.error);
      db.prepare('UPDATE subscriptions SET guild_id=? WHERE id=?').run(guild, sub.id);
      try { hosting.writeEnv(getSub(sub.id), token()); } catch (err) { console.error(err); }
      if (sub.status === 'active') await hosting.restart(sub.id);
      log(i.client, embed('تغيير سيرفر', `اشتراك #${sub.id} → \`${guild}\` بواسطة ${i.user}`));
      return i.editReply({
        content: `تم نقل البوت للسيرفر \`${guild}\`${sub.status === 'active' ? ' وأعدنا تشغيله' : ''}.${v.inGuild ? '' : '\nالبوت مو موجود في السيرفر الجديد، ادخله من الزر تحت.'}`,
        components: [row(linkBtn('دعوة البوت', inviteUrl(sub.bot_id, guild), 'bot'))],
      });
    }
    case 'pause':
      pauseSub(sub);
      return back();
    case 'resume':
      resumeSub(sub);
      return back();
    case 'update': {
      await i.deferReply({ ephemeral: true });
      const service = db.prepare('SELECT * FROM services WHERE id=?').get(sub.service_id);
      if (!service?.file_path) return i.editReply('ما فيه ملف تحديث لهذي الخدمة.');
      const wasActive = sub.status === 'active';
      hosting.stop(sub.id);
      try {
        await i.editReply(`${E('clock')} جاري تحديث البوت...`);
        await hosting.deploy(sub, service, token(), true);
        if (wasActive) await hosting.restart(sub.id);
        return i.editReply('تم تحديث بوتك لآخر نسخة، وبياناتك محفوظة.');
      } catch (err) {
        console.error(err);
        if (wasActive) hosting.start(sub.id);
        return i.editReply('فشل التحديث، تواصل مع الإدارة.');
      }
    }
    case 'details': {
      const service = db.prepare('SELECT name FROM services WHERE id=?').get(sub.service_id);
      const t = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(total),0) s FROM orders WHERE (sub_id=? OR id=?) AND status IN ('done','paid','in_progress')").get(sub.id, sub.order_id);
      const running = hosting.isRunning(sub.id);
      const e = embed(`${E('info')} تفاصيل الاشتراك #${sub.id}`).addFields(
        { name: 'الخدمة', value: service?.name || '-', inline: true },
        { name: 'البوت', value: `${sub.bot_name || '-'}\n\`${sub.bot_id}\``, inline: true },
        { name: 'الحالة', value: STATUS[sub.status] || sub.status, inline: true },
        { name: 'تاريخ الشراء', value: ts(sub.created, 'F'), inline: true },
        { name: sub.status === 'paused' ? 'المتبقي (متجمد)' : 'ينتهي', value: sub.status === 'paused' ? `${Math.max(0, Math.ceil((sub.expires_at - (sub.paused_at || Date.now())) / DAY))} يوم` : `${ts(sub.expires_at, 'F')}\n${ts(sub.expires_at)}`, inline: true },
        { name: 'آخر تشغيل', value: sub.last_start ? `${ts(sub.last_start)} ${running ? '(يعمل الحين)' : '(متوقف)'}` : '-', inline: true },
        { name: 'السيرفر', value: `\`${sub.guild_id}\``, inline: true },
        { name: 'البورت', value: `\`${sub.port || '-'}\``, inline: true },
        { name: 'الدفعات', value: `${t.n} • ${money(t.s)}`, inline: true },
      );
      return i.reply({ embeds: [e], ephemeral: true });
    }
    case 'orders': {
      const list = db.prepare("SELECT o.*, s.name sname FROM orders o LEFT JOIN services s ON s.id=o.service_id WHERE (o.sub_id=? OR o.id=?) AND o.status NOT IN ('draft','cancelled') ORDER BY o.id DESC LIMIT 10").all(sub.id, sub.order_id);
      const text = list.map((o) => `**#${o.id}** ${o.kind === 'renew' ? 'تجديد' : 'شراء'} • ${o.sname || '-'} • ${money(o.total)}${o.coupon ? ` (${o.coupon})` : ''} • ${OSTATUS[o.status] || o.status} • ${ts(o.created)}`).join('\n');
      return i.reply({ embeds: [embed(`${E('receipt')} الطلبات السابقة`, text || 'ما فيه طلبات.')], ephemeral: true });
    }
    case 'invite': {
      if (!isStaff(i.member)) return reply(i, { content: 'للإدارة فقط.' });
      await i.deferReply({ ephemeral: true });
      let code = null;
      try {
        const chans = await (await hosting.api(`/guilds/${sub.guild_id}/channels`, token())).json();
        const text = Array.isArray(chans) && chans.find((c) => c.type === 0);
        if (text) {
          const r = await hosting.api(`/channels/${text.id}/invites`, token(), { method: 'POST', body: JSON.stringify({ max_age: 3600, max_uses: 1, unique: true }) });
          if (r.ok) code = (await r.json()).code;
        }
      } catch {}
      const lines = [
        `**السيرفر:** https://discord.com/channels/${sub.guild_id}`,
        code ? `**دعوة للسيرفر (ساعة، استخدام واحد):** https://discord.gg/${code}` : 'ما قدرت أسوي دعوة للسيرفر (البوت مو داخله أو ما عنده صلاحية إنشاء دعوات).',
        `**دعوة البوت:** ${inviteUrl(sub.bot_id, sub.guild_id)}`,
      ];
      return i.editReply(lines.join('\n'));
    }
    case 'extend':
      if (!isStaff(i.member)) return reply(i, { content: 'للإدارة فقط.' });
      return i.showModal(modal(`sb:extendModal:${sub.id}`, 'تمديد الاشتراك', input('days', 'عدد الأيام (سالب للتقليل)')));
    case 'extendModal': {
      if (!isStaff(i.member)) return reply(i, { content: 'للإدارة فقط.' });
      const d = Number(i.fields.getTextInputValue('days'));
      if (!Number.isFinite(d) || d === 0) return reply(i, { content: 'اكتب عدد أيام صحيح.' });
      const base = sub.status === 'expired' ? Math.max(Date.now(), sub.expires_at) : sub.expires_at;
      db.prepare('UPDATE subscriptions SET expires_at=?, warned=0 WHERE id=?').run(base + d * DAY, sub.id);
      if (sub.status === 'expired' && base + d * DAY > Date.now()) { db.prepare("UPDATE subscriptions SET status='active' WHERE id=?").run(sub.id); hosting.start(sub.id); }
      log(i.client, embed('تمديد اشتراك', `#${sub.id} ${d > 0 ? '+' : ''}${d} يوم بواسطة ${i.user}`));
      return reply(i, { content: `تم ${d > 0 ? 'تمديد' : 'تقليل'} الاشتراك ${Math.abs(d)} يوم.` });
    }
    case 'delete':
      return i.update({
        embeds: [embed(`${E('warning')} تأكيد الحذف`, 'راح يتم حذف البوت وملفاته نهائياً ولا يمكن التراجع. متأكد؟')],
        files: [],
        components: [row(btn(`sb:delok:${sub.id}`, 'نعم، احذف', S.Secondary, 'trash'), btn(`sb:back:${sub.id}`, 'رجوع', S.Secondary, 'undo'))],
      });
    case 'delok':
      hosting.remove(sub);
      db.prepare("UPDATE subscriptions SET status='deleted', token_enc='' WHERE id=?").run(sub.id);
      log(i.client, embed('اشتراك محذوف', `#${sub.id} حذفه <@${i.user.id}>`));
      return i.update({ content: 'تم حذف الاشتراك.', embeds: [], components: [], files: [] });
    case 'renew': {
      await i.deferReply({ ephemeral: true });
      const { channel, created } = await tickets.ensureChannel(i.guild, i.user);
      if (created) await tickets.welcome(channel, i.user);
      const o = orders.newOrder({ userId: i.user.id, serviceId: sub.service_id, channelId: channel.id, kind: 'renew', subId: sub.id });
      await channel.send({ content: `<@${i.user.id}>`, ...orders.summary(o) });
      return i.editReply(`أكمل التجديد من هنا: ${channel}`);
    }
  }
}

// ---------- تشغيل دوري ----------
function startScheduler(client) {
  const dm = (id, text) => client.users.fetch(id).then((u) => u.send(text)).catch(() => {});
  const tick = async () => {
    const now = Date.now();
    for (const s of db.prepare("SELECT * FROM subscriptions WHERE status='active' AND expires_at<?").all(now)) {
      hosting.stop(s.id);
      db.prepare("UPDATE subscriptions SET status='expired' WHERE id=?").run(s.id);
      dm(s.user_id, `${E('warning')} انتهى اشتراك بوتك **${s.bot_name}**. جدده من أمر /subscription.`);
    }
    for (const s of db.prepare("SELECT * FROM subscriptions WHERE status='active' AND warned=0 AND expires_at<?").all(now + 3 * DAY)) {
      db.prepare('UPDATE subscriptions SET warned=1 WHERE id=?').run(s.id);
      dm(s.user_id, `${E('bell')} اشتراك بوتك **${s.bot_name}** ينتهي قريباً ${ts(s.expires_at)}. جدده من /subscription.`);
    }
    // الإيقاف المؤقت له حد أقصى، وبعده يرجع البوت تلقائي
    for (const s of db.prepare("SELECT * FROM subscriptions WHERE status='paused' AND paused_at IS NOT NULL AND paused_at<?").all(now - pauseMax() * DAY)) {
      resumeSub(s, true);
      dm(s.user_id, `${E('bell')} انتهت مدة الإيقاف المؤقت (${pauseMax()} أيام) ورجع بوتك **${s.bot_name}** يشتغل تلقائياً.`);
    }
  };
  setInterval(tick, 5 * 60 * 1000);
  tick();
}

module.exports = { handle, command, panelPayload, adminPayload, listPayload, applyRenewal, startScheduler };
