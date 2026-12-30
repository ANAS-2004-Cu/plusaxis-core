let projectId = '';
const KINDS = ['خامات', 'عمالة', 'مقاولين باطن', 'معدات', 'نقل', 'أخرى'];
const num = (milli) => (milli / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 });
const table = (head, rows) => el('div', { className: 'scroll' }, el('table', {}, el('tr', {}, head.map((h) => el('th', { textContent: h }))),
  rows.map((r) => el('tr', {}, r.map((c) => el('td', {}, c))))));

const projectFields = (p = {}) => [{ name: 'name', label: 'اسم المشروع', value: p.name }, { name: 'client', label: 'العميل / المالك', value: p.client },
  { name: 'retentionPercent', label: 'تأمين الأعمال %', type: 'number', step: '0.01', value: p.retentionPercent ?? state.settings.retentionPercent },
  { name: 'advance', label: 'الدفعة المقدمة', type: 'money', value: p.advance ?? 0 },
  { name: 'advancePercent', label: 'يتخصم منها من كل مستخلص %', type: 'number', step: '0.01', value: p.advancePercent ?? state.settings.advancePercent },
  ...(p.id ? [{ name: 'closed', label: 'المشروع خلص', type: 'checkbox', value: p.closed }] : [])];

const itemSheet = (pid, i = {}) => ask(i.id ? 'تعديل بند' : 'بند جديد', [{ name: 'code', label: 'رقم البند', value: i.code, optional: true }, { name: 'description', label: 'وصف البند', type: 'area', value: i.description },
  { name: 'unit', label: 'الوحدة', value: i.unit ?? 'م3' }, { name: 'qty', label: 'الكمية', type: 'number', step: '0.001', value: i.qty ? i.qty / 1000 : '' }, { name: 'price', label: 'سعر الفئة', type: 'money', value: i.price }],
  (v) => cmd('saveItem', { projectId: pid, id: i.id, ...v, qty: Math.round(v.qty * 1000) }));

async function printExtract(id) {
  const x = await query('extract', { id });
  const money = (p) => el('b', { textContent: egp(p) });
  printPaper(el('div', { className: 'sheet' }, el('h2', { textContent: state.settings.shopName }), el('h3', { textContent: `مستخلص رقم ${x.number}${x.approved ? '' : ' (مسودة)'} · ${x.project}` }),
    el('p', { textContent: `العميل: ${x.client} · التاريخ: ${x.day}` }),
    table(['البند', 'الوصف', 'الوحدة', 'المقايسة', 'السابق', 'الحالي', 'الإجمالي', 'الفئة', 'القيمة'],
      x.lines.map((l) => [l.code, l.description, l.unit, num(l.contract), num(l.previous), num(l.total - l.previous), num(l.total), egp(l.price), egp(Math.round(((l.total - l.previous) * l.price) / 1000))])),
    el('p', {}, 'قيمة الأعمال: ', money(x.gross)), el('p', {}, 'تأمين أعمال: ', money(x.retention)), el('p', {}, 'استرداد دفعة مقدمة: ', money(x.advanceBack)),
    x.other > 0 && el('p', {}, `خصومات أخرى (${x.otherWhy}): `, money(x.other)), el('h3', {}, 'الصافي المستحق: ', money(x.net))));
}

async function projectView() {
  const p = await query('project', { id: projectId });
  const done = new Map(p.done.map((l) => [l.itemId, l.total]));
  const draft = new Map(p.draft.map((l) => [l.itemId, l.total]));
  const t = p.totals;
  const extractSheet = () => ask('الكميات المنفذة لحد النهارده (إجمالي)', [
    ...p.items.map((i) => ({ name: i.id, label: `${i.code} ${i.description} (${i.unit}) · المقايسة ${num(i.qty)} · السابق ${num(done.get(i.id) ?? 0)}`, type: 'number', step: '0.001', value: (draft.get(i.id) ?? done.get(i.id) ?? 0) / 1000 })),
    { name: 'other', label: 'خصومات أخرى', type: 'money', value: 0 }, { name: 'otherWhy', label: 'سبب الخصم', optional: true }],
    ({ other, otherWhy, ...v }) => cmd('saveExtract', { projectId, other, otherWhy, done: Object.entries(v).map(([itemId, q]) => ({ itemId, total: Math.round(q * 1000) })) }, () => toast('اتحفظ المستخلص كمسودة')));
  const entrySheet = (kind) => ask(kind === 'cost' ? 'مصروف على المشروع' : 'دفعة من العميل', [
    ...(kind === 'cost' ? [{ name: 'category', label: 'النوع', type: 'select', options: KINDS.map((k) => [k, k]) }] : []),
    { name: 'amount', label: 'المبلغ', type: 'money' }, { name: 'note', label: 'بيان', optional: true }], (v) => cmd('addEntry', { projectId, kind, ...v }, () => toast('اتسجل')));
  return [
    row(btn('← كل المشاريع', () => { projectId = ''; render(); }), isOwner() && btn('تعديل المشروع', () => ask(p.name, projectFields(p), (v) => cmd('saveProject', { id: p.id, ...v })))),
    title(`${p.name} · ${p.client}`),
    t && card(list([['قيمة المقايسة', t.contract], ['المنفذ المعتمد', t.executed], ['المصروف', t.cost], ['الربح على المنفذ', t.profit], ['المحصل', t.paid], ['المستحق على العميل', t.receivable], ['تأمين محجوز', t.retention]],
      ([k, v]) => [k, el('strong', { textContent: egp(v) })]), el('progress', { max: 100, value: t.percent }), note(`نسبة التنفيذ ${t.percent}%`)),
    title('المقايسة'),
    isOwner() && row(btn('بند جديد', () => itemSheet(p.id), 'primary'), btn('استيراد من Excel', () => ask('استيراد المقايسة', [{ name: 'data', label: 'انسخ من Excel: رقم البند، الوصف، الوحدة، الكمية، السعر', type: 'area' }],
      (v) => cmd('importBoq', { projectId: p.id, rows: parseTable(v.data) }, (r) => toast(`اتضاف ${r.added}` + (r.errors.length ? ` · ${r.errors[0]} (${r.errors.length} خطأ)` : '')))))),
    list(p.items, (i) => [`${i.code} ${i.description} · ${num(done.get(i.id) ?? 0)}/${num(i.qty)} ${i.unit}${i.price === null ? '' : ' · ' + egp(i.price)}`, isOwner() && btn('تعديل', () => itemSheet(p.id, i))], 'مفيش بنود.'),
    title('المستخلصات'),
    p.items.length > 0 && row(btn('مستخلص / تحديث المسودة', extractSheet, 'primary')),
    list(p.extracts, (x) => [`رقم ${x.number} · ${x.day} · ${x.net === null ? '' : egp(x.net)} · ${x.approved ? 'معتمد' : 'مسودة'}`,
      x.net !== null && btn('طباعة', () => printExtract(x.id)),
      isOwner() && !x.approved && btn('اعتماد', () => confirmThen('اعتماد المستخلص ' + x.number, () => cmd('approveExtract', { id: x.id }))),
      isOwner() && x === p.extracts.at(-1) && btn('إلغاء', () => confirmThen('إلغاء المستخلص ' + x.number, () => cmd('dropExtract', { id: x.id })))], 'مفيش مستخلصات.'),
    title('المصروفات والدفعات'),
    row(btn('مصروف', () => entrySheet('cost')), isOwner() && btn('دفعة من العميل', () => entrySheet('payment'))),
    list(p.entries, (e) => [`${e.day} · ${e.category} · ${egp(e.amount)}${e.note ? ' · ' + e.note : ''} · ${e.actor}`, isOwner() && btn('إلغاء', () => confirmThen('إلغاء القيد', () => cmd('voidEntry', { id: e.id })))], 'مفيش.'),
  ];
}

function projectsTab() {
  if (projectId && state.projects.some((p) => p.id === projectId)) return projectView();
  return [isOwner() && row(btn('مشروع جديد', () => ask('مشروع جديد', projectFields(), (v) => cmd('saveProject', v)), 'primary')),
    list(state.projects, (p) => [`${p.name} · ${p.client} · ${p.percent}%${p.closed ? ' · خلص' : ''}${p.totals ? ' · مستحق ' + egp(p.totals.receivable) : ''}`,
      btn('فتح', () => { projectId = p.id; render(); })], 'مفيش مشاريع لسه.')];
}

start({
  title: 'PlusAxis مقاولات',
  noDrawer: true,
  tabs: [
    { id: 'projects', label: 'المشاريع', show: projectsTab },
    { id: 'settings', label: 'الإعدادات', owner: true, show: () => {
      const s = state.settings;
      const f = (name, label, type, extra) => ({ name, label, type, value: s[name], ...extra });
      return settingsForm([f('shopName', 'اسم المكتب'), f('retentionPercent', 'تأمين الأعمال الافتراضي %', 'number', { step: '0.01' }), f('advancePercent', 'خصم الدفعة المقدمة الافتراضي %', 'number', { step: '0.01' }),
        f('staffSeesPrices', 'المهندسين يشوفوا الأسعار', 'checkbox'), f('allowOverContract', 'اسمح بتنفيذ أكتر من كمية المقايسة', 'checkbox')]);
    } },
  ],
});
