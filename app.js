'use strict';
const STATUSES = ['Карантин', 'Возврат', 'Брак', 'Претензия', 'Излишки', 'Образцы'];
const FIELDS = ['code', 'name', 'supplier', 'prodDate', 'shelf', 'qty', 'place', 'status', 'comment'];
const ROLES = ['МЗП', 'Кладовщик', 'Оператор'];
const KEY = 'quarantine-db-v1';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

let db = load();
let filter = 'Все';

function load() {
  const empty = { user: null, items: [], events: [], outbox: [], server: null };
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...empty, ...JSON.parse(raw) } : empty;
  } catch (e) {
    // не затираем повреждённую базу: откладываем копию
    try { localStorage.setItem(KEY + '-broken-' + Date.now(), localStorage.getItem(KEY)); } catch (_) {}
    return empty;
  }
}
// Перед каждым изменением перечитываем базу: приложение может быть открыто в двух вкладках.
function commit(change) {
  const next = load();
  if (!next.user) next.user = db.user;
  change(next);
  try { localStorage.setItem(KEY, JSON.stringify(next)); }
  catch (e) { toast('Не удалось сохранить: нет места в памяти'); return false; }
  db = next;
  render();
  return true;
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const fmt = iso => new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const days = iso => Math.max(0, Math.floor((Date.now() - new Date(iso)) / 86400000));
const person = u => `${u.name} (${u.role})`;
const ruDate = d => d.toLocaleDateString('ru-RU');

// Годен до: дата производства + N месяцев (31 января + 1 мес. = последний день февраля)
function expiry(i) {
  const [y, m, d] = String(i.prodDate || '').split('-').map(Number);
  const [, num, unit] = String(i.shelf || '').match(/^(\d+)\s*(мес|сут)?$/) || [];
  const n = Number(num);
  if (!y || !m || !d || !n) return null;
  // без единицы — старые записи, там срок был в месяцах
  const date = unit === 'сут' ? new Date(y, m - 1, d + n)
    : new Date(y, m - 1 + n, Math.min(d, new Date(y, m + n, 0).getDate()));
  const now = new Date();
  const left = Math.round((date - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  return { date, left, urgent: left < 30, text: left < 0 ? `просрочен на ${-left} дн.` : `${left} дн.` };
}

function el(tag, cls, ...kids) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  n.append(...kids.filter(k => k !== null && k !== ''));
  return n;
}
function button(cls, text, onclick) {
  const b = el('button', cls, text);
  b.type = 'button';
  b.onclick = onclick;
  return b;
}
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 2600);
}

/* ---------- отрисовка ---------- */
function render() {
  $('#login').hidden = !!db.user;
  $('#passLabel').hidden = !SERVER_URL || !!db.server;
  $('#userPass').required = !$('#passLabel').hidden;
  $('#app').hidden = !db.user;
  if (!db.user) return;
  $('#who').textContent = `${db.user.name} · ${db.user.role}`;
  const active = db.items.filter(i => !i.closedAt);
  $('#count').textContent = active.length || '';
  $('#suppliers').replaceChildren(...[...new Set(db.items.map(i => i.supplier))].map(s => new Option(s)));
  renderList(active);
  renderStatus();
  renderHistory();
}

const byDate = (a, b) => a.createdAt.localeCompare(b.createdAt);
const byText = key => (a, b) => String(a[key]).localeCompare(String(b[key]), 'ru', { sensitivity: 'base' }) || byDate(a, b);
const left = i => expiry(i)?.left ?? Infinity; // без срока — в конец
const SORTS = {
  old: byDate,
  new: (a, b) => byDate(b, a),
  supplier: byText('supplier'),
  author: byText('author'),
  expiry: (a, b) => (left(a) === left(b) ? byDate(a, b) : left(a) - left(b))
};

const matches = (query, ...fields) => fields.join(' ').toLowerCase().includes(query.trim().toLowerCase());

function renderList(active) {
  $('#chips').replaceChildren(...['Все', ...STATUSES].map(s => {
    const n = s === 'Все' ? active.length : active.filter(i => i.status === s).length;
    return button(s === filter ? 'on' : '', `${s} ${n}`, () => { filter = s; render(); });
  }));
  const q = $('#search').value;
  const rows = active
    .filter(i => (filter === 'Все' || i.status === filter) && matches(q, i.code, i.name, i.supplier, i.place, i.author))
    .sort(SORTS[$('#sort').value] || SORTS.old);
  $('#list').replaceChildren(...(rows.length ? rows.map(i => {
    const d = days(i.createdAt);
    const x = expiry(i);
    return card(() => openItem(i.id),
      el('span', 'top', el('strong', '', i.name), el('span', 'badge s-' + i.status, i.status)),
      el('div', 'meta', `${i.code ? 'Код ' + i.code + ' · ' : ''}${i.supplier} · кол-во: ${i.qty} · место: ${i.place}`),
      el('div', 'meta', `Поставил: ${i.author} · `, el('span', d >= 7 ? 'old' : '', d ? `${d} дн. в карантине` : 'сегодня')),
      x ? el('div', 'meta', `Годен до ${ruDate(x.date)} · `, el('span', x.urgent ? 'old' : '', x.left < 0 ? x.text : `осталось ${x.text}`)) : null,
      i.comment ? el('div', 'meta', '💬 ' + i.comment) : null
    );
  }) : [el('div', 'empty', active.length ? 'Ничего не найдено' : 'В карантине пусто')]));
}
function card(onclick, ...kids) {
  const b = button('item glass', '', onclick);
  b.append(...kids.filter(Boolean));
  return b;
}

function renderHistory() {
  const q = $('#hsearch').value;
  const rows = db.events
    .filter(e => matches(q, e.action, e.user, e.item.code, e.item.name, e.item.supplier, e.item.place))
    .sort((a, b) => b.at.localeCompare(a.at));
  const out = [];
  let last = '';
  for (const e of rows) {
    const day = new Date(e.at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
    if (day !== last) out.push(el('div', 'day', (last = day)));
    out.push(card(() => openEvent(e),
      el('span', 'top', el('strong', '', e.item.name), el('span', 'badge s-' + e.item.status, e.item.status)),
      el('div', 'meta', `${e.action} · ${fmt(e.at).slice(-5)}`),
      el('div', 'meta', e.user)
    ));
  }
  $('#history').replaceChildren(...(out.length ? out : [el('div', 'empty', 'Записей пока нет')]));
}

/* ---------- окно с подробностями ---------- */
function openSheet(title, ...nodes) {
  $('#sheetBody').replaceChildren(el('h2', '', title), ...nodes.filter(Boolean));
  $('#sheet').hidden = false;
  $('.sheet-box').scrollTop = 0;
  document.body.style.overflow = 'hidden';
}
function closeSheet() { $('#sheet').hidden = true; document.body.style.overflow = ''; }

function details(rows) {
  return el('dl', '', ...rows.filter(r => r[1]).map(([k, v, cls]) => el('div', '', el('dt', '', k), el('dd', cls || '', String(v)))));
}
const expiryRows = i => {
  const x = expiry(i);
  return x ? [['Годен до', ruDate(x.date)], ['Осталось срока', x.text, x.urgent ? 'old' : '']] : [['Срок годности', 'не указан']];
};
const itemRows = i => [
  ['Код товара', i.code], ['Поставщик', i.supplier],
  ['Дата производства', i.prodDate && i.prodDate.split('-').reverse().join('.')], ['Срок годности', /^\d+$/.test(i.shelf) ? i.shelf + ' мес' : i.shelf], ...expiryRows(i),
  ['Количество', i.qty], ['Место хранения', i.place],
  ['Статус', i.status], ['Комментарий', i.comment],
  ['Поставил в карантин', i.author], ['Дата постановки', fmt(i.createdAt)],
  ['Снял с карантина', i.closedBy], ['Дата снятия', i.closedAt && fmt(i.closedAt)]
];

function openEvent(e) {
  const current = db.items.find(i => i.id === e.item.id);
  openSheet(e.item.name,
    details([['Действие', e.action], ['Кто', e.user], ['Когда', fmt(e.at)], ['Изменения', e.note]]),
    details(itemRows(e.item)),
    current ? button('btn', 'Открыть текущую карточку', () => openItem(current.id)) : null);
}

function addEvent(d, action, item, note, changes) {
  const e = { id: uid(), at: new Date().toISOString(), user: person(d.user), action, note: note || '', item: { ...item }, changes };
  d.events.push(e);
  if (d.server) d.outbox.push(e.id);
}

function openItem(id) {
  const i = db.items.find(x => x.id === id);
  if (!i) return;
  openSheet(i.name, details(itemRows(i)), i.closedAt ? null : el('div', 'stack',
    button('btn primary', 'Изменить', () => editItem(i)),
    button('btn', 'Снять с карантина', () => closeItem(i))));
}

function editItem(i) {
  const form = $('#addForm').cloneNode(true);
  form.removeAttribute('id');
  form.className = '';
  form.reset();
  setupForm(form);
  fillForm(form, i);
  form.querySelector('.btn').textContent = 'Сохранить изменения';
  form.onsubmit = ev => {
    ev.preventDefault();
    const data = readForm(form);
    if (!data) return;
    const labels = { code: 'Код', prodDate: 'Дата производства', shelf: 'Срок, мес.', name: 'Наименование', supplier: 'Поставщик', qty: 'Количество', place: 'Место', status: 'Статус', comment: 'Комментарий' };
    const ok = commit(d => {
      const item = d.items.find(x => x.id === i.id);
      if (!item || item.closedAt) return;
      const changed = Object.keys(labels).filter(k => data[k] !== (i[k] || '') && data[k] !== (item[k] || ''));
      const note = changed.map(k => `${labels[k]}: ${item[k] || '—'} → ${data[k] || '—'}`).join('\n');
      if (!note) return;
      const changes = Object.fromEntries(changed.map(k => [k, data[k]]));
      Object.assign(item, changes, { updatedAt: new Date().toISOString() });
      addEvent(d, 'Изменение', item, note, changes);
    });
    if (ok) { closeSheet(); toast('Сохранено'); sync(); }
  };
  openSheet('Изменить запись', form);
}

function closeItem(i) {
  const note = el('textarea');
  note.rows = 3;
  note.maxLength = 1000;
  note.placeholder = 'Например: пришло задание, принят на склад';
  openSheet('Снять с карантина?',
    el('label', '', 'Что сделали с товаром', note),
    el('div', 'stack',
      button('btn primary', 'Снять с карантина', () => {
        const ok = commit(d => {
          const item = d.items.find(x => x.id === i.id);
          if (!item || item.closedAt) return;
          const now = new Date().toISOString();
          Object.assign(item, { closedAt: now, closedBy: person(d.user), updatedAt: now });
          addEvent(d, 'Снят с карантина', item, note.value.trim());
        });
        if (ok) { closeSheet(); toast('Товар снят с карантина'); sync(); }
      }),
      button('btn', 'Отмена', () => openItem(i.id))));
}

const ZONES = ['5А', '4А'];
const OTHER = 'Другой МХ';

// «01022026» → «01.02.2026»
const maskDate = v => [v.slice(0, 2), v.slice(2, 4), v.slice(4, 8)].filter(Boolean).join('.');
function isoDate(v) {
  const [, d, m, y] = v.match(/^(\d{2})\.(\d{2})\.(20\d{2})$/) || [];
  const date = new Date(y, m - 1, d);
  return y && date.getDate() === Number(d) && date.getMonth() === m - 1 && date <= new Date() ? `${y}-${m}-${d}` : '';
}

function showPlace(form) {
  const zone = form.elements.zone.value;
  const fixed = ZONES.includes(zone);
  form.querySelector('.cell').hidden = !fixed;
  form.querySelector('.cell b').textContent = zone;
  form.elements.p1.required = form.elements.p2.required = fixed;
  form.elements.placeFree.hidden = zone !== OTHER;
  form.elements.placeFree.required = zone === OTHER;
}

function setupForm(form) {
  const { prodDate, shelfNum, zone, p1, p2 } = form.elements;
  prodDate.oninput = () => (prodDate.value = maskDate(prodDate.value.replace(/\D/g, '')));
  shelfNum.oninput = () => (shelfNum.value = shelfNum.value.replace(/\D/g, ''));
  for (const p of [p1, p2]) p.oninput = () => {
    p.value = p.value.replace(/\D/g, '');
    if (p === p1 && p.value.length === 2) p2.focus();
  };
  zone.onchange = () => showPlace(form);
  showPlace(form);
}

function fillForm(form, i) {
  const f = form.elements;
  for (const k of ['code', 'name', 'supplier', 'status', 'comment']) f[k].value = i[k] || '';
  f.prodDate.value = i.prodDate ? i.prodDate.split('-').reverse().join('.') : '';
  const [, shelf, shelfUnit] = String(i.shelf || '').match(/^(\d+)\s*(мес|сут)?$/) || [];
  f.shelfNum.value = shelf || '';
  f.shelfUnit.value = shelfUnit || 'мес';
  const [, qty, qtyUnit] = String(i.qty || '').match(/^(.*?)\s+(Кор\(удал\)|Кг|Паллет)$/) || [];
  f.qtyNum.value = qty || i.qty || '';
  f.qtyUnit.value = qtyUnit || ''; // у старой записи формат выбирает сотрудник
  const [, z, a, b] = String(i.place || '').match(/^(5А|4А)-(\d{2})-(\d{2})$/) || [];
  f.zone.value = z || (i.place ? OTHER : '');
  f.p1.value = a || '';
  f.p2.value = b || '';
  f.placeFree.value = z ? '' : i.place || '';
  showPlace(form);
}

function readForm(form) {
  const v = name => form.elements[name].value.trim();
  const fail = text => { toast(text); return null; };
  const data = { code: v('code'), name: v('name'), supplier: v('supplier'), status: v('status'), comment: v('comment') };
  if (!data.code || !data.name || !data.supplier) return fail('Заполните все обязательные поля');
  data.prodDate = isoDate(v('prodDate'));
  if (!data.prodDate) return fail('Проверьте дату производства: ДД.ММ.ГГГГ, не позже сегодня');
  if (!(Number(v('shelfNum')) > 0)) return fail('Укажите срок годности');
  data.shelf = `${Number(v('shelfNum'))} ${v('shelfUnit')}`;
  if (!v('qtyNum') || !v('qtyUnit')) return fail('Укажите количество и формат');
  data.qty = `${v('qtyNum')} ${v('qtyUnit')}`;
  if (ZONES.includes(v('zone'))) {
    if (!v('p1') || !v('p2')) return fail('Заполните место хранения');
    data.place = `${v('zone')}-${v('p1').padStart(2, '0')}-${v('p2').padStart(2, '0')}`;
  } else data.place = v('zone') === OTHER ? v('placeFree') : '';
  if (!data.place) return fail('Заполните место хранения');
  return data;
}

/* ---------- Excel ---------- */
const ITEM_COLS = [['id', 'ID', 18], ['code', 'Код товара', 16], ['name', 'Наименование', 32], ['supplier', 'Поставщик', 24], ['prodDate', 'Дата производства', 18], ['shelf', 'Срок годности', 18], ['qty', 'Количество', 12], ['place', 'Место хранения', 18], ['status', 'Статус', 14], ['comment', 'Комментарий', 36], ['author', 'Поставил', 26], ['createdAt', 'Дата постановки', 20], ['closedBy', 'Снял', 26], ['closedAt', 'Дата снятия', 20], ['updatedAt', 'Изменён', 20]];
const EVENT_COLS = [['eventId', 'ID события', 18], ['at', 'Когда', 20], ['user', 'Кто', 26], ['action', 'Действие', 18], ['note', 'Изменения / примечание', 40], ...ITEM_COLS];
const DATES = ['createdAt', 'closedAt', 'updatedAt', 'at'];

function addSheet(wb, title, cols, rows) {
  const ws = wb.addWorksheet(title, { views: [{ state: 'frozen', ySplit: 1 }] });
  cols = [...cols, ['expires', 'Годен до', 14]];
  rows = rows.map(r => { const x = expiry(r); return { ...r, expires: x ? ruDate(x.date) : '' }; });
  ws.columns = cols.map(([key, header, width]) => ({ key, header, width, hidden: key === 'id' || key === 'eventId', style: DATES.includes(key) ? { numFmt: 'dd.mm.yyyy hh:mm' } : { numFmt: '@' } }));
  // Excel хранит время без часового пояса, поэтому пишем местное
  const local = iso => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000); };
  rows.forEach(r => ws.addRow(Object.fromEntries(cols.map(([k]) => [k, DATES.includes(k) ? (r[k] ? local(r[k]) : null) : (r[k] || '')]))));
  ws.getRow(1).eachCell(c => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F6FE0' } };
  });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
}

async function buildWorkbook() {
  const wb = new ExcelJS.Workbook();
  addSheet(wb, 'Карантин', ITEM_COLS, db.items.filter(i => !i.closedAt));
  addSheet(wb, 'Все товары', ITEM_COLS, db.items);
  addSheet(wb, 'История', EVENT_COLS, db.events.map(e => ({ ...e.item, eventId: e.id, at: e.at, user: e.user, action: e.action, note: e.note })));
  return wb.xlsx.writeBuffer();
}

async function exportExcel() {
  try {
    const name = `karantin_${new Date().toLocaleDateString('sv')}.xlsx`;
    const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const file = new File([await buildWorkbook()], name, { type });
    const download = () => {
      const a = el('a');
      a.href = URL.createObjectURL(file);
      a.download = name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    };
    // iPhone: «Поделиться» открывается только по прямому нажатию, поэтому даём отдельную кнопку
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      openSheet('Файл Excel готов', el('div', 'stack',
        button('btn primary', 'Сохранить / отправить', () => navigator.share({ files: [file] }).catch(e => { if (e.name !== 'AbortError') download(); })),
        button('btn', 'Скачать', download)));
    } else download();
  } catch (e) {
    console.error(e);
    toast('Не удалось создать файл');
  }
}

function readRows(ws, cols) {
  if (!ws) return [];
  const header = {};
  ws.getRow(1).eachCell((c, n) => (header[String(c.value).trim()] = n));
  const rows = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const r = {};
    for (const [key, title] of cols) {
      const column = header[title] || (key === 'shelf' && header['Срок годности, мес.']); // старые выгрузки
      const cell = column ? row.getCell(column) : null;
      const v = cell ? cell.value : null;
      if (DATES.includes(key)) {
        r[key] = v instanceof Date ? new Date(v.getTime() + new Date(v).getTimezoneOffset() * 60000).toISOString() : '';
      } else r[key] = v === null ? '' : String(cell.text).trim();
    }
    rows.push(r);
  });
  return rows;
}

const pickItem = r => Object.fromEntries(ITEM_COLS.map(([k]) => [k, r[k] || '']));

async function importExcel(file) {
  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await file.arrayBuffer());
    if (!wb.getWorksheet('Все товары') || !wb.getWorksheet('История')) return toast('Это не файл из приложения');
    const items = readRows(wb.getWorksheet('Все товары'), ITEM_COLS).filter(r => r.id && r.name && r.createdAt && STATUSES.includes(r.status));
    const events = readRows(wb.getWorksheet('История'), EVENT_COLS).filter(r => r.eventId && r.id && r.at);
    let added = 0;
    const ok = commit(d => {
      for (const r of items) {
        const old = d.items.find(x => x.id === r.id);
        const next = pickItem(r);
        if (!old) { d.items.push(next); added++; continue; }
        // снятие с карантина не отменяется; иначе побеждает более свежая правка
        const newer = (next.updatedAt || '') > (old.updatedAt || '');
        if (old.closedAt && !next.closedAt) continue;
        if (newer || (next.closedAt && !old.closedAt)) Object.assign(old, next);
      }
      const known = new Set(d.events.map(e => e.id));
      for (const r of events) if (!known.has(r.eventId)) {
        d.events.push({ id: r.eventId, at: r.at, user: r.user, action: r.action, note: r.note, item: pickItem(r) });
        if (d.server) d.outbox.push(r.eventId);
      }
    });
    if (ok) { closeSheet(); toast(`Загружено. Новых товаров: ${added}`); sync(); }
  } catch (e) {
    console.error(e);
    toast('Не удалось прочитать файл');
  }
}

/* ---------- Google Таблица ---------- */
let syncing = false, again = false, lastSync = '', syncError = '';

function renderStatus() {
  const n = db.outbox.length;
  $('#sync').textContent = !db.server ? 'Только на этом телефоне'
    : syncError ? `⚠︎ ${syncError}${n ? ' · ждут отправки: ' + n : ''}`
    : n ? `Ждут отправки: ${n}` : lastSync ? `✓ Общая база · ${lastSync}` : 'Подключение…';
}

async function request(server, events) {
  if (events.length) await request(server, []); // сначала проверяем версию скрипта
  // text/plain — чтобы Apps Script принял запрос без предварительной проверки CORS
  const res = await fetch(server.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ key: server.key, events }), signal: AbortSignal.timeout(45000) });
  const data = await res.json();
  if (data.error) throw new Error(data.error === 'key' ? 'Неверный пароль' : 'Ошибка таблицы');
  if (data.v !== 2) throw new Error('Обновите Code.gs в таблице');
  if (!Array.isArray(data.items) || !Array.isArray(data.events)) throw new Error('Ошибка таблицы');
  return data;
}

// Накладываем на ответ сервера то, что ещё не успели отправить
function replay(d, e) {
  const item = d.items.find(x => x.id === e.item.id);
  if (!item) d.items.push({ ...e.item });
  else if (!item.closedAt && e.action === 'Изменение') Object.assign(item, e.changes || e.item, { updatedAt: e.at });
  else if (!item.closedAt && e.action === 'Снят с карантина') Object.assign(item, { closedAt: e.item.closedAt, closedBy: e.item.closedBy });
}

async function sync() {
  db = load();
  if (!db.server || !db.user) return;
  if (syncing) { again = true; return; }
  syncing = true;
  const server = db.server;
  const sent = new Set(db.outbox);
  try {
    const data = await request(server, db.events.filter(e => sent.has(e.id)));
    if (load().server?.url === server.url) {
      commit(d => {
        d.outbox = d.outbox.filter(id => !sent.has(id));
        const pending = d.events.filter(e => d.outbox.includes(e.id));
        d.items = data.items;
        d.events = data.events;
        pending.forEach(e => { replay(d, e); d.events.push(e); });
      });
      lastSync = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
      syncError = '';
    }
  } catch (e) {
    console.warn(e);
    syncError = ['Неверный пароль', 'Ошибка таблицы', 'Обновите Code.gs в таблице'].includes(e.message) ? e.message : 'Нет связи';
  }
  syncing = false;
  if (db.user) renderStatus();
  if (again) { again = false; sync(); }
}

const stack = (...kids) => el('div', 'stack', ...kids.filter(Boolean));

function connect(d, server) {
  if (d.server?.url !== server.url) d.outbox = d.events.map(e => e.id); // всё накопленное уйдёт в таблицу
  d.server = server;
}

function connectForm() {
  const field = (title, type, value) => {
    const input = el('input');
    input.type = type;
    input.value = value;
    input.autocapitalize = 'off';
    input.spellcheck = false;
    return [el('label', '', title, input), input];
  };
  const [urlLabel, url] = field('Ссылка веб-приложения (…/exec)', 'url', SERVER_URL || db.server?.url || '');
  urlLabel.hidden = !!SERVER_URL; // ссылка уже вшита в config.js
  const [keyLabel, key] = field('Пароль склада', 'password', db.server?.key || '');
  const submit = button('btn primary', 'Подключить', async () => {
    const server = { url: url.value.trim(), key: key.value.trim() };
    if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(server.url) || !server.key) return toast('Проверьте ссылку и пароль');
    submit.disabled = true;
    submit.textContent = 'Проверяю…';
    try {
      await request(server, []);
      commit(d => {
        connect(d, server);
      });
      closeSheet();
      toast('Таблица подключена');
      sync();
    } catch (e) {
      toast(['Неверный пароль', 'Обновите Code.gs в таблице'].includes(e.message) ? e.message : 'Не удалось подключиться');
      submit.disabled = false;
      submit.textContent = 'Подключить';
    }
  });
  openSheet('Google Таблица', stack(urlLabel, keyLabel, submit,
    db.server ? button('btn', 'Отключить', () => { commit(d => { d.server = null; d.outbox = []; }); closeSheet(); }) : null));
}

/* ---------- события ---------- */
$$('select[name=status]').forEach(s => s.append(...STATUSES.map(v => new Option(v))));

$('#loginForm').onsubmit = e => {
  e.preventDefault();
  const name = $('#userName').value.trim();
  const role = $('#userRole').value;
  if (!name || !ROLES.includes(role)) return toast('Введите имя и выберите должность');
  const key = $('#userPass').value.trim();
  commit(d => {
    d.user = { name, role };
    if (SERVER_URL && !d.server && key) connect(d, { url: SERVER_URL, key });
  });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  sync();
};

$('#addForm').onsubmit = e => {
  e.preventDefault();
  const data = readForm(e.target);
  if (!data) return;
  const ok = commit(d => {
    const now = new Date().toISOString();
    const item = { id: uid(), ...data, author: person(d.user), createdAt: now, updatedAt: now, closedAt: '', closedBy: '' };
    d.items.push(item);
    addEvent(d, 'Поставлен в карантин', item);
  });
  if (ok) { e.target.reset(); showPlace(e.target); document.activeElement.blur(); toast('Добавлено в карантин'); sync(); }
};

$$('nav button').forEach(b => (b.onclick = () => {
  $$('nav button').forEach(x => x.classList.toggle('on', x === b));
  $$('[data-page]').forEach(p => (p.hidden = p.dataset.page !== b.dataset.tab));
  $('#title').textContent = { add: 'Новая запись', list: 'В карантине', history: 'История' }[b.dataset.tab];
  render();
  scrollTo(0, 0);
}));

$('#menuBtn').onclick = () => openSheet('Настройки',
  details([['Сотрудник', db.user.name], ['Должность', db.user.role]]),
  stack(
    button('btn primary', db.server ? 'Обновить сейчас' : 'Подключить Google Таблицу', () => { if (db.server) { closeSheet(); sync(); } else connectForm(); }),
    db.server ? button('btn', 'Настройки подключения', connectForm) : null,
    button('btn', 'Выгрузить в Excel', exportExcel),
    button('btn', 'Загрузить из Excel', () => $('#file').click()),
    button('btn', 'Сменить сотрудника', () => {
      closeSheet();
      $('#loginForm').reset();
      db.user = null;
      try { const s = load(); s.user = null; localStorage.setItem(KEY, JSON.stringify(s)); } catch (_) {}
      render();
    })));

$('#file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) importExcel(f); };
$('#search').oninput = $('#hsearch').oninput = render;
setupForm($('#addForm'));
try { $('#sort').value = localStorage.getItem('quarantine-sort') || 'old'; } catch (_) {}
$('#sort').onchange = () => { try { localStorage.setItem('quarantine-sort', $('#sort').value); } catch (_) {} render(); };
$('#closeSheet').onclick = closeSheet;
$('#sheet').onclick = e => { if (e.target.id === 'sheet') closeSheet(); };
addEventListener('storage', () => { db = load(); render(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { render(); sync(); } });
addEventListener('online', sync);
setInterval(() => { if (!document.hidden) sync(); }, 30000);

// если ссылку в config.js заменили, переходим на новую
if (SERVER_URL && db.server && db.server.url !== SERVER_URL) commit(d => connect(d, { url: SERVER_URL, key: d.server.key }));
render();
sync();
if (SERVER_URL && db.user && !db.server) connectForm();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
