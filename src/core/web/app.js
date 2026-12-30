// Screen kit shared by every product. Text always goes in through textContent.
const $ = (id) => document.getElementById(id);
let token = sessionStorage.token || '', state, product, tab, shown = '', turn = 0, dirty = false, skew = 0;
const egp = (p) => (p / 100).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ج';
const piasters = (v) => Math.round(Number(v) * 100);
const isOwner = () => state.me.role === 'owner';

function el(tag, props = {}, ...kids) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false && k !== ''));
  return node;
}
const btn = (label, onclick, cls = '') => el('button', { type: 'button', textContent: label, onclick, className: cls });
const row = (...kids) => el('div', { className: 'row' }, ...kids);
const title = (t) => el('h2', { textContent: t });
const note = (t) => el('p', { className: 'muted', textContent: t });
const card = (...kids) => el('div', { className: 'card' }, ...kids);
const list = (items, line, empty = 'مفيش حاجة لسه.') => items.length
  ? el('ul', {}, items.map((x) => { const [main, ...actions] = [line(x)].flat(); return el('li', {}, el('span', {}, main), el('span', { className: 'row' }, actions)); }))
  : note(empty);

function toast(msg) { $('toast').textContent = msg; clearTimeout(toast.t); toast.t = setTimeout(() => ($('toast').textContent = ''), 5000); }

async function api(path, body) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + token, ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  const data = await res.json();
  if (res.status === 401 && token) { token = sessionStorage.token = ''; shown = ''; start(product); }
  if (!res.ok) throw new Error(data.error);
  return data;
}
// Success is shown only after the main computer has saved the operation.
async function cmd(name, args, after) {
  try { const { result } = await api('/api/cmd', { name, args }); dirty = false; await refresh(true); after?.(result); }
  catch (e) { toast(e.message); }
}
const query = async (name, args = {}) => (await api('/api/query', { name, args })).result;

// One description of a field gives the input and how to read its value.
function control(f) {
  if (f.type === 'select') {
    const s = el('select', {}, f.options.map(([value, textContent]) => el('option', { value, textContent })));
    if (f.value !== undefined) s.value = f.value;
    return [s, () => s.value];
  }
  if (f.type === 'checkbox') { const i = el('input', { type: 'checkbox', checked: !!f.value }); return [i, () => i.checked]; }
  if (f.type === 'days') {
    const boxes = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'].map((d, n) =>
      el('input', { type: 'checkbox', value: n, checked: (f.value ?? []).includes(n), ariaLabel: d }));
    return [el('div', { className: 'row' }, boxes.map((b) => el('label', { className: 'check' }, b, ' ' + b.ariaLabel))), () => boxes.filter((b) => b.checked).map((b) => Number(b.value))];
  }
  if (f.type === 'area') { const a = el('textarea', { rows: 4, value: f.value ?? '', required: !f.optional }); return [a, () => a.value]; }
  const attrs = {
    money: { type: 'number', min: '0', step: '0.25', inputMode: 'decimal' },
    number: { type: 'number', min: '0', step: f.step ?? '1', inputMode: 'decimal' },
    pin: { type: 'password', inputMode: 'numeric', pattern: '\\d{4,8}', autocomplete: 'off' },
    tel: { type: 'tel' }, date: { type: 'date' }, time: { type: 'time' },
  }[f.type] ?? {};
  const value = f.type === 'money' && f.value !== undefined && f.value !== '' ? f.value / 100 : (f.value ?? '');
  const i = el('input', { ...attrs, value, required: !f.optional });
  return [i, () => (f.type === 'money' ? piasters(i.value) : f.type === 'number' ? Number(i.value) : i.value)];
}

function controls(fields) {
  const made = fields.map((f) => ({ f, c: control(f) }));
  return {
    nodes: made.map(({ f, c: [node] }) => (f.type === 'checkbox'
      ? el('label', { className: 'check' }, node, ' ' + f.label)
      : el(f.type === 'days' ? 'div' : 'label', {}, f.label, node))),
    values: () => Object.fromEntries(made.map(({ f, c: [, read] }) => [f.name, read()])),
  };
}

function ask(heading, fields, submit) {
  const { nodes, values } = controls(fields);
  const form = $('form');
  form.replaceChildren(title(heading), ...nodes, row(el('button', { textContent: 'تأكيد', className: 'primary' }), btn('رجوع', () => $('dlg').close())));
  // Returning nothing lets the dialog close; a submit may open the next one.
  form.onsubmit = (e) => { e.preventDefault(); $('dlg').close(); submit(values()); };
  $('dlg').showModal();
}
const confirmThen = (heading, run) => ask(heading, [], run);

/** A settings form kept on the page. */
function settingsForm(fields, save = 'saveSettings') {
  const { nodes, values } = controls(fields);
  return el('form', { className: 'card', oninput: () => (dirty = true), onsubmit: (e) => { e.preventDefault(); cmd(save, values(), () => toast('اتحفظت')); } },
    nodes, row(el('button', { className: 'primary', textContent: 'حفظ الإعدادات' })));
}

function printPaper(...nodes) { $('paper').replaceChildren(...nodes); print(); }
function receipt(shop, lines, total) {
  printPaper(el('div', { className: 'receipt' }, el('h3', { textContent: shop }), el('p', { textContent: new Date().toLocaleString('ar-EG') }),
    el('table', {}, lines.map(([name, amount]) => el('tr', {}, el('td', { textContent: name }), el('td', { textContent: egp(amount) })))),
    el('h3', { textContent: 'الإجمالي ' + egp(total) })));
}

/** Opens in Excel. Cells that look like formulas are kept as text. */
function downloadCsv(name, rows) {
  const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s) && isNaN(Number(s))) s = "'" + s; return '"' + s.replaceAll('"', '""') + '"'; };
  const a = el('a', { href: URL.createObjectURL(new Blob(['\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' })), download: name + '.csv' });
  a.click(); URL.revokeObjectURL(a.href);
}
/** Cells pasted from Excel are separated by tabs; CSV files by commas or semicolons. */
function parseTable(textValue) {
  return textValue.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split(l.includes('\t') ? '\t' : /[,;]/).map((c) => c.trim().replace(/^"|"$/g, '')));
}

async function downloadBackup() {
  const res = await fetch('/api/backup', { headers: { authorization: 'Bearer ' + token } });
  if (!res.ok) return toast('النسخ الاحتياطي لصاحب المكان بس');
  const a = el('a', { href: URL.createObjectURL(await res.blob()), download: 'plusaxis-backup.db' });
  a.click(); URL.revokeObjectURL(a.href);
}

function drawer() {
  const s = state.shift;
  return row(
    s ? btn('تقفيل الوردية', () => ask('تقفيل الوردية', [{ name: 'countedCash', label: 'عدّ الدرج واكتب المبلغ', type: 'money' }], (v) =>
        cmd('closeShift', v, (diff) => toast(diff === 0 ? 'الدرج مظبوط' : (diff > 0 ? 'زيادة ' : 'عجز ') + egp(Math.abs(diff))))))
      : btn('فتح وردية', () => ask('فتح وردية', [{ name: 'openingCash', label: 'الفلوس اللي في الدرج', type: 'money' }], (v) => cmd('openShift', v)), 'primary'),
    s && btn('مصروف', () => ask('مصروف من الدرج', [{ name: 'amount', label: 'المبلغ', type: 'money' }, { name: 'reason', label: 'السبب' }], (v) => cmd('expense', v, () => toast('اتسجل')))),
    s && s.expected !== null && el('span', { className: 'muted', textContent: 'المفروض في الدرج: ' + egp(s.expected) }),
  );
}

/** Users, PINs, backup and logout are the same everywhere. */
function accountTab() {
  return [
    row(btn('غيّر رقمي السري', () => ask('رقم سري جديد', [{ name: 'pin', label: 'الرقم السري', type: 'pin' }], (v) => cmd('changePin', v, () => toast('اتغير')))),
      btn('خروج', async () => { await api('/api/logout', {}); token = sessionStorage.token = ''; shown = ''; start(product); })),
    isOwner() && [
      title('المستخدمين'),
      row(btn('إضافة موظف', () => ask('موظف جديد', [{ name: 'name', label: 'الاسم' }, { name: 'pin', label: 'الرقم السري', type: 'pin' }], (v) => cmd('addUser', { ...v, role: 'cashier' })), 'primary')),
      list(state.users, (u) => [`${u.name} · ${u.role === 'owner' ? 'صاحب المكان' : 'موظف'}`,
        u.name !== state.me.name && btn('رقم سري', () => ask('رقم سري لـ ' + u.name, [{ name: 'pin', label: 'الرقم السري', type: 'pin' }], (v) => cmd('changePin', { name: u.name, ...v }))),
        u.name !== state.me.name && btn('حذف', () => confirmThen('حذف ' + u.name, () => cmd('removeUser', { name: u.name })))]),
      title('نسخة احتياطية'), note('بتتعمل نسخة تلقائيًا على الجهاز الرئيسي. نزّل نسخة واحفظها على فلاشة كمان.'), row(btn('تنزيل نسخة', downloadBackup)),
    ],
  ].flat();
}

async function start(definition) {
  product = definition;
  if (token) return refresh(true);
  const { needed, code } = await api('/api/setup');
  const { nodes, values } = controls([{ name: 'name', label: 'الاسم' }, { name: 'pin', label: 'الرقم السري', type: 'pin' }, ...(needed && code ? [{ name: 'code', label: 'كود الإعداد' }] : [])]);
  $('status').textContent = '';
  $('title').textContent = product.title;
  $('app').replaceChildren(el('form', { className: 'card', onsubmit: async (e) => {
      e.preventDefault();
      try {
        const v = values();
        if (needed) await api('/api/setup', v);
        token = sessionStorage.token = (await api('/api/login', v)).token;
        await refresh(true);
      } catch (err) { toast(err.message); }
    } }, title(needed ? 'إنشاء حساب صاحب المكان' : 'تسجيل الدخول'), nodes, row(el('button', { className: 'primary', textContent: 'دخول' }))));
}

async function refresh(force) {
  try { state = await api('/api/state'); } catch { return; }
  skew = state.now - Date.now();
  const key = JSON.stringify({ ...state, now: 0 });
  // Background updates wait while something is being typed.
  const typing = dirty || (/INPUT|TEXTAREA/.test(document.activeElement?.tagName) && document.activeElement.value && $('app').contains(document.activeElement));
  if (force || (key !== shown && !typing)) { shown = key; await render(); }
}

async function render() {
  const tabs = [...product.tabs, { id: 'account', label: 'الحساب', show: accountTab }].filter((t) => !t.owner || isOwner());
  if (!tabs.some((t) => t.id === tab)) tab = tabs[0].id;
  const mine = ++turn;
  const current = tabs.find((t) => t.id === tab);
  const content = [await current.show()].flat(Infinity);
  if (mine !== turn) return; // a newer render started while this one was loading
  $('title').textContent = state.settings?.shopName || state.settings?.centerName || product.title;
  $('status').textContent = [state.me.name, state.shift ? 'وردية ' + state.shift.cashier : product.noDrawer ? '' : 'مفيش وردية',
    state.sync && (state.pending ? state.pending + ' عملية لسه ما اترفعتش' : 'كله متزامن')].filter(Boolean).join(' · ');
  $('app').replaceChildren(el('nav', {}, tabs.map((t) => el('button', { type: 'button', textContent: t.label, ariaCurrent: t.id === tab ? 'page' : 'false',
      onclick: () => { tab = t.id; dirty = false; render(); } }))),
    ...[product.noDrawer || current.id === 'account' ? null : drawer(), ...content].filter(Boolean));
  product.after?.();
}

setInterval(() => token && !$('dlg').open && refresh(), 3000);

// ---- Screens shared by the products that sell stock ----
let basket = [], itemSearch = '';

const itemFields = (i = {}, pharmacy) => [
  { name: 'name', label: 'اسم الصنف', value: i.name }, { name: 'barcode', label: 'الباركود', value: i.barcode, optional: true },
  { name: 'unit', label: 'الوحدة (قطعة، علبة، جرام)', value: i.unit ?? 'قطعة' }, { name: 'price', label: 'سعر البيع', type: 'money', value: i.price ?? 0 },
  { name: 'min', label: 'نبهني لما يوصل لـ', type: 'number', value: i.min ?? 0 },
  ...(pharmacy ? [{ name: 'ingredient', label: 'المادة الفعالة (للبدائل)', value: i.ingredient, optional: true }] : [])];

/** A search box that also takes a barcode reader: it types the code and presses Enter. */
function searchBox(onEnter) {
  const box = el('input', { id: 'search', value: itemSearch, placeholder: 'باركود أو اسم الصنف', ariaLabel: 'بحث' });
  const form = el('form', { onsubmit: async (e) => { e.preventDefault(); itemSearch = box.value; await onEnter?.(); box.blur(); render(); } }, box);
  // Phone camera scanning: only in browsers that have a barcode detector, and only over HTTPS.
  return 'BarcodeDetector' in window && isSecureContext ? row(form, btn('كاميرا', () => scan((code) => { box.value = code; form.requestSubmit(); }))) : form;
}

async function scan(found) {
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); }
  catch { return toast('الكاميرا مش متاحة'); }
  const video = el('video', { muted: true, playsInline: true, srcObject: stream });
  const dlg = $('dlg');
  $('form').onsubmit = null;
  $('form').replaceChildren(video, btn('رجوع', () => dlg.close()));
  dlg.addEventListener('close', () => stream.getTracks().forEach((t) => t.stop()), { once: true });
  dlg.showModal();
  await video.play();
  const detector = new BarcodeDetector();
  while (dlg.open) {
    const [hit] = await detector.detect(video).catch(() => []);
    if (hit) { dlg.close(); return found(hit.rawValue); }
    await new Promise((ok) => setTimeout(ok, 200));
  }
}

function addToBasket(item) {
  const line = basket.find((l) => l.itemId === item.id);
  if (line) line.qty += 1; else basket.push({ itemId: item.id, name: item.name, price: item.price, qty: 1 });
}

function checkout() {
  const total = basket.reduce((s, l) => s + l.price * l.qty, 0);
  ask('تحصيل ' + egp(total), [{ name: 'discount', label: 'خصم (جنيه)', type: 'money', value: 0 }, { name: 'credit', label: 'آجل', type: 'checkbox' },
    { name: 'customer', label: 'اسم العميل', optional: true }, { name: 'print', label: 'اطبع إيصال', type: 'checkbox' }],
    ({ print: wanted, ...v }) => cmd('sell', { ...v, lines: basket.map(({ itemId, qty }) => ({ itemId, qty })) }, (r) => {
      basket = []; render(); toast('اتباع بـ ' + egp(r.total));
      if (wanted) receipt(state.settings.shopName, r.lines, r.total);
    }));
}

async function sellTab(extra) {
  const found = await query('findItems', { q: itemSearch });
  const total = basket.reduce((s, l) => s + l.price * l.qty, 0);
  return [
    searchBox(async () => {
      const hits = await query('findItems', { q: itemSearch });
      if (hits.length === 1) { addToBasket(hits[0]); itemSearch = ''; }
    }),
    basket.length > 0 && card(title('الفاتورة: ' + egp(total)),
      list(basket, (l) => [`${l.name} × ${l.qty} = ${egp(l.price * l.qty)}`,
        btn('−', () => { l.qty -= 1; if (!l.qty) basket = basket.filter((x) => x !== l); render(); }), btn('+', () => { l.qty += 1; render(); })]),
      row(btn('تحصيل', checkout, 'primary'), btn('مسح', () => { basket = []; render(); }))),
    list(found, (i) => [`${i.name} · ${egp(i.price)} · الرصيد ${i.qty}`, btn('أضف', () => { addToBasket(i); render(); }), extra?.(i)], 'مفيش أصناف. ضيفها من تبويب المخزون.'),
  ];
}

async function stockTab({ pharmacy, sellable = true } = {}) {
  const found = await query('findItems', { q: itemSearch });
  const receive = (i) => ask('وارد: ' + i.name, [{ name: 'qty', label: 'الكمية', type: 'number' }, { name: 'cost', label: 'سعر شراء الوحدة', type: 'money' },
    { name: 'expiry', label: 'الصلاحية', type: 'date', optional: true }, { name: 'supplier', label: 'المورد', optional: true },
    { name: 'paid', label: 'اتدفع من الدرج', type: 'checkbox' }], (v) => cmd('receive', { itemId: i.id, ...v }, () => toast('اتسجل')));
  const importSheet = () => ask('استيراد أصناف', [{ name: 'data', label: 'انسخ من Excel: الاسم، الباركود، الوحدة، سعر البيع، التكلفة، الكمية، الصلاحية (2027-12-31)' + (pharmacy ? '، المادة الفعالة' : ''), type: 'area' }],
    (v) => cmd('importItems', { rows: parseTable(v.data) }, (r) => toast(`اتضاف ${r.added}` + (r.errors.length ? ` · ${r.errors[0]} (${r.errors.length} خطأ)` : ''))));
  return [
    isOwner() && row(btn('صنف جديد', () => ask('صنف جديد', itemFields({}, pharmacy), (v) => cmd('saveItem', v)), 'primary'), btn('استيراد من Excel', importSheet),
      btn('تنزيل الأرصدة', () => downloadCsv('المخزون', [['الصنف', 'الباركود', 'الرصيد', 'الوحدة', 'سعر البيع', 'أقرب صلاحية'], ...found.map((i) => [i.name, i.barcode, i.qty, i.unit, sellable ? i.price / 100 : '', i.expiry])]))),
    searchBox(),
    list(found, (i) => [
      [el('strong', { textContent: i.name }), el('div', { className: 'muted', textContent: [`الرصيد ${i.qty} ${i.unit}`, i.expiry && 'أقرب صلاحية ' + i.expiry].filter(Boolean).join(' · ') })],
      btn('وارد', () => receive(i)),
      btn('صرف', () => ask('صرف: ' + i.name, [{ name: 'qty', label: 'الكمية', type: 'number' }, { name: 'why', label: 'لمين أو ليه' }], (v) => cmd('issue', { itemId: i.id, ...v }, () => toast('اتصرف')))),
      isOwner() && btn('جرد', () => ask('جرد: ' + i.name, [{ name: 'counted', label: 'العدد الموجود فعلًا', type: 'number' }], (v) => cmd('recount', { itemId: i.id, ...v }, (d) => toast(d === 0 ? 'مظبوط' : 'الفرق ' + d)))),
      isOwner() && btn('تعديل', () => ask(i.name, itemFields(i, pharmacy), (v) => cmd('saveItem', { id: i.id, ...v })))]),
  ];
}

async function alertsTab() {
  const a = await query('alerts');
  return [title('نواقص'), list(a.low, (i) => `${i.name}: فاضل ${i.qty} ${i.unit} (الحد ${i.min})`, 'مفيش نواقص.'),
    a.low.length > 0 && row(btn('تنزيل طلبية', () => downloadCsv('النواقص', [['الصنف', 'الرصيد', 'الحد', 'الوحدة'], ...a.low.map((i) => [i.name, i.qty, i.min, i.unit])]))),
    title('صلاحيات قربت'), list(a.expiring, (i) => `${i.name}: ${i.qty} · ${i.expired ? 'منتهي ' : 'ينتهي '}${i.expiry}`, 'مفيش.')];
}

async function invoicesTab() {
  const [h, owing] = [await query('history'), await query('customers')];
  return [title('آخر الفواتير'),
    list(h.sales, (s) => [`${egp(s.total)}${s.credit ? ' · آجل ' + s.customer : ''}${s.returned ? ' · مرتجع' : ''}`,
      btn('طباعة', () => receipt(state.settings.shopName, s.lines, s.total)),
      isOwner() && !s.returned && btn('مرتجع', () => confirmThen('إرجاع الفاتورة ' + egp(s.total), () => cmd('returnSale', { saleId: s.id })))], 'مفيش فواتير.'),
    title('الآجل'),
    list(owing, (c) => [`${c.name}: ${egp(c.owed)}`, btn('تحصيل', () => ask('تحصيل من ' + c.name, [{ name: 'amount', label: 'المبلغ', type: 'money', value: c.owed }], (v) => cmd('collect', { customer: c.name, ...v })))], 'مفيش آجل.'),
    title('حركة المخزن'), list(h.moves, (m) => `${m.name}: ${m.qty > 0 ? '+' : ''}${m.qty} · ${m.why} · ${m.actor}`)];
}

let range = {};
async function reportsTab() {
  const r = await query('report', range);
  const pick = (name, label) => { const i = el('input', { type: 'date', value: r[name], onchange: () => { range = { ...range, [name]: i.value }; render(); } }); return el('label', {}, label, i); };
  const rows = [['عدد الفواتير', r.invoices], ['المبيعات', egp(r.total)], ['تكلفة البضاعة', egp(r.cost)], ['الربح', egp(r.profit)], ['قيمة المخزون', egp(r.stockValue)]];
  return [row(pick('from', 'من'), pick('to', 'إلى')), list(rows, ([k, v]) => [k, el('strong', { textContent: v })]),
    title('الأكثر مبيعًا'), list(r.top, ([n, q]) => `${n}: ${q}`),
    row(btn('تنزيل Excel', () => downloadCsv(`تقرير-${r.from}-${r.to}`, [...rows, [], ['الصنف', 'الكمية'], ...r.top])))];
}

function retailSettings(extra = []) {
  const s = state.settings;
  const f = (name, label, type) => ({ name, label, type, value: s[name] });
  return settingsForm([f('shopName', 'اسم المكان'), f('allowNegative', 'اسمح بالبيع لو الرصيد صفر', 'checkbox'), f('expiryWarningDays', 'نبهني قبل الصلاحية بكام يوم', 'number'),
    f('maxCashierDiscountPercent', 'أقصى خصم للموظف %', 'number'), ...extra.map(([n, l, t]) => f(n, l, t))]);
}
