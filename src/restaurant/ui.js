let order = [], table = '';

function orderTab() {
  const sections = [...new Set(state.dishes.map((d) => d.section))];
  const tableBox = el('input', { value: table, placeholder: 'رقم الترابيزة (فاضي = تيك أواي)', ariaLabel: 'الترابيزة', oninput: () => (table = tableBox.value) });
  const add = (d) => { const l = order.find((x) => x.dishId === d.id); if (l) l.qty += 1; else order.push({ dishId: d.id, name: d.name, price: d.price, qty: 1, note: '' }); render(); };
  return [
    order.length > 0 && card(title('الطلب: ' + egp(order.reduce((s, l) => s + l.price * l.qty, 0))), tableBox,
      list(order, (l) => [`${l.name} × ${l.qty}${l.note ? ' (' + l.note + ')' : ''}`,
        btn('ملاحظة', () => ask(l.name, [{ name: 'note', label: 'ملاحظة للمطبخ', value: l.note, optional: true }], (v) => { l.note = v.note; render(); })),
        btn('−', () => { l.qty -= 1; if (!l.qty) order = order.filter((x) => x !== l); render(); })]),
      row(btn('ابعت للمطبخ', () => cmd('placeOrder', { table, lines: order }, (n) => { order = []; table = ''; render(); toast('طلب رقم ' + n); }), 'primary'))),
    state.dishes.length === 0 && note('ضيف الأطباق من تبويب المنيو.'),
    sections.map((s) => [title(s), row(state.dishes.filter((d) => d.section === s && d.available).map((d) => btn(`${d.name} · ${egp(d.price)}`, () => add(d))))]),
  ];
}

const orderCard = (o, ...actions) => card(el('strong', { textContent: `طلب ${o.number} · ${o.table ? 'ترابيزة ' + o.table : 'تيك أواي'}` }),
  el('ul', {}, o.lines.map((l) => el('li', { textContent: `${l.qty} × ${l.name}${l.note ? ' (' + l.note + ')' : ''}` }))), row(...actions));

const pay = (o) => ask('تحصيل ' + egp(o.total), [{ name: 'discount', label: 'خصم (جنيه)', type: 'money', value: 0 }, { name: 'print', label: 'اطبع إيصال', type: 'checkbox' }],
  ({ print: wanted, ...v }) => cmd('payOrder', { id: o.id, ...v }, (r) => { toast('اتحصل ' + egp(r.total)); if (wanted) receipt(state.settings.shopName, r.lines, r.total); }));

function kitchenTab() {
  const waiting = state.orders.filter((o) => o.status === 'new');
  return waiting.length ? el('div', { className: 'grid' }, waiting.map((o) => orderCard(o, btn('جاهز', () => cmd('setStatus', { id: o.id, status: 'ready' }), 'primary')))) : note('مفيش طلبات مستنية.');
}

function tillTab() {
  return state.orders.length ? el('div', { className: 'grid' }, state.orders.map((o) => orderCard(o,
    el('strong', { textContent: egp(o.total) + (o.status === 'ready' ? ' · جاهز' : '') }),
    btn('تحصيل', () => pay(o), 'primary'),
    o.status === 'ready' && btn('اتقدم', () => cmd('setStatus', { id: o.id, status: 'served' })),
    (isOwner() || state.settings.cashierCanCancel) && btn('إلغاء', () => confirmThen('إلغاء طلب ' + o.number, () => cmd('setStatus', { id: o.id, status: 'cancelled' })))))) : note('مفيش طلبات مفتوحة.');
}

async function menuTab() {
  const items = await query('findItems', {});
  const fields = (d = {}) => [{ name: 'name', label: 'اسم الطبق', value: d.name }, { name: 'section', label: 'القسم', value: d.section, optional: true },
    { name: 'price', label: 'السعر', type: 'money', value: d.price }, { name: 'available', label: 'متاح', type: 'checkbox', value: d.available ?? true }];
  const recipe = (d) => ask('مكونات ' + d.name, items.map((i) => ({ name: i.id, label: `${i.name} (${i.unit}) للطبق الواحد`, type: 'number', value: d.recipe.find((r) => r.itemId === i.id)?.qty ?? 0 })),
    (v) => cmd('saveDish', { ...d, recipe: Object.entries(v).filter(([, qty]) => qty > 0).map(([itemId, qty]) => ({ itemId, qty })) }));
  return [row(btn('طبق جديد', () => ask('طبق جديد', fields(), (v) => cmd('saveDish', v)), 'primary'),
      el('a', { href: '/menu', target: '_blank', textContent: 'افتح منيو العملاء' })),
    list(state.dishes, (d) => [`${d.name} · ${d.section} · ${egp(d.price)}${d.available ? '' : ' · مش متاح'}`,
      btn('تعديل', () => ask(d.name, fields(d), (v) => cmd('saveDish', { id: d.id, ...v }))),
      items.length > 0 && btn('المكونات', () => recipe(d))])];
}

start({
  title: 'PlusAxis مطعم',
  tabs: [
    { id: 'order', label: 'طلب', show: orderTab },
    { id: 'kitchen', label: 'المطبخ', show: kitchenTab },
    { id: 'till', label: 'التحصيل', show: tillTab },
    { id: 'menu', label: 'المنيو', owner: true, show: menuTab },
    { id: 'stock', label: 'الخامات', show: () => stockTab({ sellable: false }) },
    { id: 'alerts', label: 'النواقص', show: alertsTab },
    { id: 'invoices', label: 'الفواتير', show: invoicesTab },
    { id: 'reports', label: 'التقارير', owner: true, show: reportsTab },
    { id: 'settings', label: 'الإعدادات', owner: true, show: () => retailSettings([['servicePercent', 'خدمة الصالة %', 'number'], ['cashierCanCancel', 'الموظف يلغي طلب', 'checkbox']]) },
  ],
});
