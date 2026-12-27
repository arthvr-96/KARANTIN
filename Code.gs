// Общая база «Карантин склада». Вставить в Google Таблицу: Расширения → Apps Script.
const PASSWORD = 'ПРИДУМАЙТЕ_ПАРОЛЬ'; // замените на свой и никому постороннему не передавайте

const ITEM_COLS = [['id','ID'],['name','Наименование'],['supplier','Поставщик'],['qty','Количество'],['place','Место хранения'],['status','Статус'],['comment','Комментарий'],['author','Поставил'],['createdAt','Дата постановки'],['closedBy','Снял'],['closedAt','Дата снятия'],['updatedAt','Изменён'],['code','Код товара'],['prodDate','Дата производства'],['shelf','Срок годности, мес.']];
const EVENT_COLS = [['eventId','ID события'],['at','Когда'],['user','Кто'],['action','Действие'],['note','Изменения / примечание']].concat(ITEM_COLS);
const DATES = ['createdAt','closedAt','updatedAt','at'];
const FIELDS = ['code','prodDate','shelf','name','supplier','qty','place','status','comment'];

function doPost(e) {
  let lock;
  try {
    const req = JSON.parse(e.postData.contents);
    if (PASSWORD === 'ПРИДУМАЙТЕ_ПАРОЛЬ' || req.key !== PASSWORD) return json({ error: 'key' });
    lock = LockService.getScriptLock();
    lock.waitLock(20000);
    const items = read('Товары', ITEM_COLS), events = read('История', EVENT_COLS);
    if (apply(items, events, req.events || [])) board(items.rows);
    return json({
      v: 2,
      items: items.rows.map(r => pick(r, ITEM_COLS)),
      events: events.rows.slice(-1000).map(r => ({ id: r.eventId, at: r.at, user: r.user, action: r.action, note: r.note, item: pick(r, ITEM_COLS) }))
    });
  } catch (err) {
    return json({ error: String(err) });
  } finally {
    if (lock) lock.releaseLock();
  }
}

function apply(items, events, incoming) {
  const byId = new Map(items.rows.map(r => [r.id, r]));
  const seen = new Set(events.rows.map(r => r.eventId));
  let changed = false;
  incoming.sort((a, b) => String(a.at).localeCompare(String(b.at))).forEach(ev => {
    if (!ev.id || !ev.item || !ev.item.id || seen.has(ev.id)) return;
    let item = byId.get(ev.item.id), action = ev.action;
    if (!item) {
      item = pick(ev.item, ITEM_COLS);
      byId.set(item.id, item);
      write(items, ITEM_COLS, item);
    } else if (action === 'Снят с карантина') {
      if (item.closedAt) action = 'Не применено: уже снят';
      else {
        item.closedAt = ev.item.closedAt; item.closedBy = ev.item.closedBy; item.updatedAt = ev.at;
        write(items, ITEM_COLS, item);
      }
    } else if (action === 'Изменение') {
      if (item.closedAt) action = 'Не применено: уже снят';
      else {
        const changes = ev.changes || ev.item;
        FIELDS.forEach(f => { if (f in changes) item[f] = changes[f]; });
        item.updatedAt = ev.at;
        write(items, ITEM_COLS, item);
      }
    }
    write(events, EVENT_COLS, Object.assign(pick(item, ITEM_COLS), { eventId: ev.id, at: ev.at, user: ev.user, action: action, note: ev.note }));
    seen.add(ev.id);
    changed = true;
  });
  return changed;
}

function pick(r, cols) {
  const o = {};
  cols.forEach(c => (o[c[0]] = r[c[0]] || ''));
  return o;
}

function sheet(title, cols) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(title);
  if (!sh) sh = ss.insertSheet(title);
  if (sh.getLastRow() === 0 || sh.getLastColumn() < cols.length) {
    sh.getRange(1, 1, 1, cols.length).setValues([cols.map(c => c[1])]).setFontWeight('bold').setBackground('#1f6fe0').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}

function read(title, cols) {
  const sh = sheet(title, cols);
  const rows = sh.getDataRange().getValues().slice(1).map((v, n) => {
    const r = { row: n + 2 };
    cols.forEach((c, i) => (r[c[0]] = v[i] instanceof Date ? v[i].toISOString() : String(v[i])));
    return r;
  });
  return { sheet: sh, rows: rows };
}

// Апостроф не даёт тексту стать формулой или потерять нули в начале
function cell(key, value) {
  if (!value) return '';
  return DATES.indexOf(key) >= 0 ? new Date(value) : "'" + value;
}

function write(table, cols, r) {
  const isNew = !r.row;
  if (isNew) { table.rows.push(r); r.row = table.rows.length + 1; }
  table.sheet.getRange(r.row, 1, 1, cols.length).setValues([cols.map(c => cell(c[0], r[c[0]]))]);
}

// Лист «Карантин»: только то, что лежит сейчас
function board(rows) {
  const sh = sheet('Карантин', ITEM_COLS);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, ITEM_COLS.length).clearContent();
  const data = rows.filter(r => !r.closedAt).map(r => ITEM_COLS.map(c => cell(c[0], r[c[0]])));
  if (data.length) sh.getRange(2, 1, data.length, ITEM_COLS.length).setValues(data);
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
