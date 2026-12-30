const $ = (id) => document.getElementById(id);
let token = sessionStorage.token || '', state, skew = 0, shown = '';
// Each product page defines render().
const egp = (p) => (p / 100).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ج';
const piasters = (v) => Math.round(Number(v) * 100);

// Text always goes in through textContent, so names typed by users cannot inject HTML.
function el(tag, props = {}, ...kids) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids.filter((k) => k !== null && k !== false));
  return node;
}
const btn = (label, onclick, cls = '') => el('button', { type: 'button', textContent: label, onclick, className: cls });
function toast(msg) { $('toast').textContent = msg; clearTimeout(toast.t); toast.t = setTimeout(() => ($('toast').textContent = ''), 4000); }

async function api(path, body) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + token, ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  const data = await res.json();
  if (res.status === 401) { token = sessionStorage.token = ''; shown = ''; start(); }
  if (!res.ok) throw new Error(data.error);
  return data;
}
// Success is shown only after the main computer has saved the operation.
async function cmd(name, args, after) {
  try { const { result } = await api('/api/cmd', { name, args }); await refresh(); after?.(result); }
  catch (e) { toast(e.message); }
}

function ask(title, fields, submit) {
  const form = $('form');
  const inputs = fields.map(([label, attrs]) => el('input', { required: true, ...attrs }));
  form.replaceChildren(
    el('h2', { textContent: title }),
    ...fields.map(([label], i) => el('label', {}, label, inputs[i])),
    el('div', { className: 'row' }, el('button', { textContent: 'تأكيد', className: 'primary' }), btn('رجوع', () => $('sheet').close())),
  );
  form.onsubmit = () => submit(...inputs.map((i) => i.value));
  $('sheet').showModal();
}
const moneyField = { type: 'number', min: '0', step: '0.25', inputMode: 'decimal' };
const pinField = { type: 'password', inputMode: 'numeric', pattern: '\\d{4,8}', autocomplete: 'off' };

async function start() {
  if (token) return refresh();
  const { needed } = await api('/api/setup');
  const name = el('input', { required: true }), pin = el('input', { required: true, ...pinField });
  $('status').textContent = '';
  $('app').replaceChildren(el('form', { className: 'card', onsubmit: async (e) => {
      e.preventDefault();
      try {
        if (needed) await api('/api/setup', { name: name.value, pin: pin.value });
        token = sessionStorage.token = (await api('/api/login', { name: name.value, pin: pin.value })).token;
        await refresh();
      } catch (err) { toast(err.message); }
    } },
    el('h2', { textContent: needed ? 'إنشاء حساب صاحب المكان' : 'تسجيل الدخول' }),
    el('label', {}, 'الاسم', name), el('label', {}, 'الرقم السري', pin),
    el('div', { className: 'row' }, el('button', { className: 'primary', textContent: 'دخول' }))));
}

async function refresh() {
  try { state = await api('/api/state'); } catch (e) { return; }
  skew = state.now - Date.now();
  const key = JSON.stringify({ ...state, now: 0 });
  if (key !== shown) { shown = key; render(); }
}

const query = async (name, args) => (await api('/api/query', { name, args })).result;
const syncLabel = () => (state.pending ? state.pending + ' عملية لسه ما اترفعتش' : 'كله متزامن');

function shiftButtons() {
  return state.shift
    ? btn('تقفيل الوردية', () => ask('تقفيل الوردية', [['عدّ الدرج واكتب المبلغ', moneyField]], (v) =>
        cmd('closeShift', { countedCash: piasters(v) }, (diff) => toast(diff === 0 ? 'الدرج مظبوط' : (diff > 0 ? 'زيادة ' : 'عجز ') + egp(Math.abs(diff))))))
    : btn('فتح وردية', () => ask('فتح وردية', [['الفلوس اللي في الدرج', moneyField]], (v) => cmd('openShift', { openingCash: piasters(v) })), 'primary');
}
const addCashierButton = () => btn('إضافة كاشير', () => ask('كاشير جديد', [['الاسم', {}], ['الرقم السري', pinField]],
  (name, pin) => cmd('addUser', { name, pin, role: 'cashier' })));
