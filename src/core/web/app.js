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
  const content = [await current.show()].flat(2);
  if (mine !== turn) return; // a newer render started while this one was loading
  $('title').textContent = state.settings?.shopName || state.settings?.centerName || product.title;
  $('status').textContent = [state.me.name, state.shift ? 'وردية ' + state.shift.cashier : product.noDrawer ? '' : 'مفيش وردية',
    state.pending ? state.pending + ' عملية لسه ما اترفعتش' : 'كله متزامن'].filter(Boolean).join(' · ');
  $('app').replaceChildren(el('nav', {}, tabs.map((t) => el('button', { type: 'button', textContent: t.label, ariaCurrent: t.id === tab ? 'page' : 'false',
      onclick: () => { tab = t.id; dirty = false; render(); } }))),
    ...[product.noDrawer || current.id === 'account' ? null : drawer(), ...content].filter(Boolean));
  product.after?.();
}

setInterval(() => token && !$('dlg').open && refresh(), 3000);
