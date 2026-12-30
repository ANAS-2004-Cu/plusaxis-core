let groupId = '', search = '';
const DAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const can = (setting) => isOwner() || state.settings[setting];
const link = (label, href) => el('a', { textContent: label, href, target: '_blank', rel: 'noopener' });
const when = (g) => [g.days.map((d) => DAY_NAMES[d]).join(' و'), g.time, g.room].filter(Boolean).join(' · ');

function groupPicker() {
  if (!state.groups.some((g) => g.id === groupId)) groupId = state.groups[0]?.id || '';
  const [node, read] = control({ type: 'select', value: groupId, options: state.groups.map((g) => [g.id, `${g.days.includes(state.today) ? '● ' : ''}${g.name} - ${g.teacher}`]) });
  node.ariaLabel = 'المجموعة';
  node.onchange = () => { groupId = read(); render(); };
  return node;
}

async function attendTab() {
  if (!state.groups.length) return note('مفيش مجموعات لسه. صاحب السنتر يضيفها من تبويب المجموعات.');
  const picker = groupPicker();
  const roster = await query('roster', { groupId });
  const code = el('input', { id: 'code', placeholder: 'مرر الكارت أو اكتب الكود', inputMode: 'numeric', autocomplete: 'off', ariaLabel: 'كود الكارت' });
  const form = el('form', { onsubmit: (e) => {
    e.preventDefault();
    const value = code.value;
    code.value = '';
    cmd('attend', { groupId, code: value }, (r) => toast(r.name + (r.due > 0 ? ' · عليه ' + egp(r.due) : ' · تمام')));
  } }, code);
  return [picker, form, title(`النهارده: حضر ${roster.filter((r) => r.present).length} من ${roster.length}`),
    list(roster, (r) => [
      [el('strong', { textContent: r.name }), ' ', el('span', { className: 'muted', textContent: r.present ? 'حاضر' : 'ما حضرش' }), r.due > 0 ? el('span', { className: 'due', textContent: ' · عليه ' + egp(r.due) }) : ''],
      r.absenceLink && link('رسالة غياب', r.absenceLink), r.dueLink && link('تذكير بالدفع', r.dueLink)])];
}

const studentFields = (s = {}) => [
  { name: 'name', label: 'الاسم', value: s.name }, { name: 'guardianPhone', label: 'موبايل ولي الأمر', type: 'tel', value: s.guardianPhone },
  { name: 'phone', label: 'موبايل الطالب (اختياري)', type: 'tel', value: s.phone, optional: true },
  { name: 'code', label: s.id ? 'كود الكارت' : 'كود كارت موجود (اختياري)', value: s.code, optional: !s.id }];

const enrollSheet = (s) => !state.groups.length ? toast('مفيش مجموعات') : ask('تسجيل ' + s.name, [
  { name: 'groupId', label: 'المجموعة', type: 'select', options: state.groups.map((g) => [g.id, `${g.name} - ${egp(g.fee)}`]) },
  ...(can('cashierCanDiscount') ? [{ name: 'fee', label: 'سعر خاص (سيبه فاضي لسعر المجموعة)', optional: true }] : [])],
  (v) => cmd('enroll', { studentId: s.id, groupId: v.groupId, ...(v.fee && { fee: piasters(v.fee) }) },
    (r) => toast(r.monthly ? 'المستحق على أول شهر ' + egp(r.firstFee) : 'اتسجل، والحساب بالحصة')));

async function studentsTab() {
  const found = await query('findStudents', { q: search });
  const box = el('input', { value: search, placeholder: 'دور بالاسم أو الكود أو موبايل ولي الأمر', ariaLabel: 'بحث', onchange: () => { search = box.value; render(); } });
  return [
    row(btn('طالب جديد', () => ask('طالب جديد', studentFields(), (v) => cmd('addStudent', v, (r) => toast('اتسجل بكود ' + r.code))), 'primary'),
      isOwner() && btn('استيراد من Excel', importSheet)),
    box,
    found.map((s) => card(el('strong', { textContent: s.name }), el('div', { className: 'muted', textContent: `كود ${s.code} · ولي الأمر ${s.guardianPhone}` }),
      list(s.groups, (g) => [
        [g.name + (g.active ? '' : ' (وقف)') + ' · ', el('span', { className: g.due > 0 ? 'due' : 'muted', textContent: g.due > 0 ? 'عليه ' + egp(g.due) : g.due < 0 ? 'دافع مقدم ' + egp(-g.due) : 'خالص' })],
        btn('تحصيل', () => ask('تحصيل من ' + s.name, [{ name: 'amount', label: 'المبلغ', type: 'money', value: g.due > 0 ? g.due : '' }], (v) =>
          cmd('pay', { studentId: s.id, groupId: g.groupId, ...v }, () => receipt(state.settings.centerName, [[`${s.name} - ${g.name}`, v.amount]], v.amount)))),
        can('cashierCanStop') && g.active && btn('إيقاف', () => confirmThen(`إيقاف ${s.name} من ${g.name}`, () => cmd('unenroll', { studentId: s.id, groupId: g.groupId })))], 'مش مسجل في مجموعة.'),
      s.payments.length > 0 && list(s.payments, (p) => [`${p.day} · دفع ${egp(p.amount)}${p.voided ? ' · ملغي' : ''}`,
        can('cashierCanVoid') && !p.voided && btn('إلغاء', () => ask('إلغاء إيصال', [{ name: 'reason', label: 'السبب' }], (v) => cmd('voidPayment', { paymentId: p.id, ...v })))]),
      row(btn('تسجيل في مجموعة', () => enrollSheet(s)), can('cashierCanEditStudents') && btn('تعديل البيانات', () => ask('تعديل بيانات الطالب', studentFields(s), (v) => cmd('editStudent', { id: s.id, ...v })))))),
  ];
}

function importSheet() {
  ask('استيراد طلاب', [
    { name: 'data', label: 'انسخ الأعمدة من Excel والصقها: الاسم، موبايل ولي الأمر، موبايل الطالب، الكود', type: 'area' },
    { name: 'groupId', label: 'سجلهم في مجموعة', type: 'select', options: [['', 'من غير مجموعة'], ...state.groups.map((g) => [g.id, g.name])] }],
    (v) => cmd('importStudents', { rows: parseTable(v.data), groupId: v.groupId || undefined }, (r) =>
      ask(`اتضاف ${r.added} طالب` + (r.errors.length ? `، و${r.errors.length} صف فيه غلط` : ''), r.errors.length ? [{ name: 'e', label: 'الأخطاء', type: 'area', value: r.errors.join('\n'), optional: true }] : [], () => {})));
}

function groupSheet(g = {}) {
  ask(g.id ? 'تعديل المجموعة' : 'مجموعة جديدة', [
    { name: 'name', label: 'اسم المجموعة', value: g.name }, { name: 'teacher', label: 'المدرس', value: g.teacher },
    { name: 'billing', label: 'نظام الدفع', type: 'select', value: g.billing, options: [['monthly', 'اشتراك شهري'], ['session', 'بالحصة']] },
    { name: 'fee', label: 'السعر', type: 'money', value: g.fee }, { name: 'teacherPercent', label: 'نسبة المدرس %', type: 'number', value: g.teacherPercent ?? 0 },
    { name: 'days', label: 'أيام الحصص', type: 'days', value: g.days }, { name: 'time', label: 'الميعاد', type: 'time', value: g.time, optional: true },
    { name: 'room', label: 'القاعة', value: g.room, optional: true }],
    (v) => cmd('saveGroup', { id: g.id, ...v }));
}

async function groupsTab() {
  const report = await query('report', {});
  const cards = el('div', {});
  const showCards = async (print) => {
    // The SVG is generated by the hub from a numeric code only, so it is safe to insert.
    const made = (await query('cards', { groupId })).map((c) => {
      const box = el('div', { className: 'qr' });
      box.innerHTML = c.svg;
      box.append(el('div', { textContent: c.name }), el('div', { textContent: c.code }));
      return box;
    });
    if (print) printPaper(...made); else cards.replaceChildren(...made);
  };
  return [
    row(btn('مجموعة جديدة', () => groupSheet(), 'primary')),
    list(state.groups, (g) => [[el('strong', { textContent: `${g.name} - ${g.teacher}` }), el('div', { className: 'muted', textContent: [egp(g.fee), when(g)].filter(Boolean).join(' · ') })], btn('تعديل', () => groupSheet(g))]),
    title('تحصيل الشهر ده'),
    list(report, (r) => [`${r.group}: ${egp(r.collected)} · للمدرس ${egp(r.teacherShare)} · للسنتر ${egp(r.centerShare)}`]),
    report.length > 0 && row(btn('تنزيل Excel', () => downloadCsv('تحصيل-الشهر', [['المجموعة', 'المدرس', 'التحصيل', 'نصيب المدرس', 'نصيب السنتر'], ...report.map((r) => [r.group, r.teacher, r.collected / 100, r.teacherShare / 100, r.centerShare / 100])]))),
    state.groups.length > 0 && [title('كروت الحضور'), groupPicker(), row(btn('اعرض الكروت', () => showCards(false)), btn('طباعة الكروت', () => showCards(true))), cards],
  ].flat();
}

function settingsTab() {
  const s = state.settings;
  const f = (name, label, type, extra = {}) => ({ name, label, type, value: s[name], ...extra });
  return settingsForm([
    f('centerName', 'اسم السنتر'),
    f('firstMonth', 'الطالب اللي يسجل في نص الشهر', 'select', { options: [['full', 'يدفع الشهر كامل'], ['prorated', 'يدفع بعدد الأيام الباقية'], ['half', 'نص الشهر لو سجل بعد يوم التحديد'], ['free', 'ببلاش لو سجل بعد يوم التحديد']] }),
    f('cutoffDay', 'يوم التحديد', 'number'),
    f('lastMonth', 'الطالب اللي يوقف في نص الشهر', 'select', { options: [['full', 'يتحسب الشهر كامل'], ['prorated', 'يتحسب لحد يوم الإيقاف'], ['none', 'ما يتحسبش']] }),
    f('debtBlocksEntry', 'منع دخول المتأخر في الدفع (صاحب السنتر يقدر يدخله)', 'checkbox'),
    f('debtLimit', 'مسموح بمتأخرات لحد (جنيه)', 'money'),
    f('cashierCanDiscount', 'الموظف يعمل خصم', 'checkbox'), f('cashierCanStop', 'الموظف يوقف طالب', 'checkbox'), f('cashierCanVoid', 'الموظف يلغي إيصال', 'checkbox'),
    f('cashierSeesCash', 'الموظف يشوف المفروض في الدرج', 'checkbox'), f('cashierCanEditStudents', 'الموظف يعدل بيانات الطلاب', 'checkbox'),
    f('absenceMessage', 'رسالة الغياب: {center} {student} {group} {date}', 'area'),
    f('dueMessage', 'تذكير بالدفع: {center} {student} {group} {amount}', 'area'),
  ]);
}

start({
  title: 'PlusAxis سنتر',
  tabs: [
    { id: 'attend', label: 'الحضور', show: attendTab },
    { id: 'students', label: 'الطلاب', show: studentsTab },
    { id: 'groups', label: 'المجموعات', owner: true, show: groupsTab },
    { id: 'settings', label: 'الإعدادات', owner: true, show: settingsTab },
  ],
  // The reader's input stays ready so the next card can be swiped straight away.
  after: () => !$('dlg').open && $('code')?.focus(),
});
