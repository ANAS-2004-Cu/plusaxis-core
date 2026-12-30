let q = '', bookDay = '', period = {};
const STATUS = { booked: 'محجوز', waiting: 'منتظر', in: 'عند الدكتور', done: 'خلص' };
const addDoctor = () => !state.doctors.length && note('صاحب العيادة يضيف الدكتور الأول من تبويب الإعدادات.');
const link = (label, href) => el('a', { textContent: label, href, target: '_blank', rel: 'noopener' });
const mayTreat = (a) => isOwner() || a.canTreat === state.me.name;

const patientFields = (p = {}) => [{ name: 'name', label: 'اسم المريض', value: p.name }, { name: 'phone', label: 'الموبايل', type: 'tel', value: p.phone },
  { name: 'birthYear', label: 'سنة الميلاد', type: 'number', value: p.birthYear || '', optional: true }, { name: 'alerts', label: 'حساسية أو أمراض مزمنة', value: p.alerts, optional: true }];
const doctorSelect = () => ({ name: 'doctorId', label: 'الدكتور', type: 'select', options: state.doctors.map((d) => [d.id, d.name]) });
const bookSheet = (p) => ask('حجز ' + p.name, [doctorSelect(), { name: 'walkIn', label: 'موجود دلوقتي (يدخل الطابور)', type: 'checkbox', value: true },
  { name: 'day', label: 'أو يوم الحجز', type: 'date', optional: true }, { name: 'time', label: 'الساعة', type: 'time', optional: true }],
  (v) => cmd('book', { patientId: p.id, ...v }, () => toast('اتحجز')));

async function visitSheet(a) {
  const names = await query('drugNames');
  ask(`كشف ${a.patient}`, [{ name: 'diagnosis', label: 'التشخيص', type: 'area', optional: true }, { name: 'notes', label: 'ملاحظات خاصة', type: 'area', optional: true },
    { name: 'drugs', label: 'الروشتة: كل دوا في سطر بالشكل «الاسم - الجرعة»', type: 'area', optional: true }, { name: 'nextVisit', label: 'ميعاد الإعادة', type: 'date', optional: true },
    { name: 'print', label: 'اطبع الروشتة', type: 'checkbox', value: true }],
    ({ print: wanted, drugs, ...v }) => {
      const rows = drugs.split('\n').filter((l) => l.trim()).map((l) => { const [name, ...dose] = l.split(' - '); return { name: name.trim(), dose: dose.join(' - ').trim() }; });
      cmd('saveVisit', { apptId: a.id, ...v, drugs: rows }, () => wanted && prescription(a, rows, v.nextVisit));
    });
  if (names.length) $('form').querySelectorAll('textarea')[2].placeholder = names.slice(-8).join('، ');
}

function prescription(a, drugs, nextVisit) {
  printPaper(el('div', { className: 'sheet' }, el('h2', { textContent: state.settings.shopName }), el('p', { textContent: `${a.doctor} · ${state.settings.address}` }),
    el('p', { textContent: `المريض: ${a.patient} · ${a.day}` }), el('h3', { textContent: 'R/' }),
    el('ol', {}, drugs.map((d) => el('li', { textContent: `${d.name} — ${d.dose}` }))), nextVisit && el('p', { textContent: 'الإعادة: ' + nextVisit })));
}

async function showFile(patientId) {
  const { patient, visits } = await query('patientFile', { patientId });
  const form = $('form');
  form.onsubmit = null;
  form.replaceChildren(title(patient.name), note([patient.alerts && 'تنبيه: ' + patient.alerts, patient.birthYear && 'مواليد ' + patient.birthYear].filter(Boolean).join(' · ')),
    ...visits.map((v) => card(el('strong', { textContent: `${v.day} · ${v.doctor}` }), el('p', { textContent: v.diagnosis }), v.notes && note(v.notes),
      el('ul', {}, v.drugs.map((d) => el('li', { textContent: `${d.name} — ${d.dose}` }))))),
    visits.length ? '' : note('مفيش زيارات سابقة.'), btn('قفل', () => $('dlg').close()));
  $('dlg').showModal();
}

function queueLine(a, today = true) {
  const due = a.fee - a.paid;
  return [[el('strong', { textContent: `${a.queue ? a.queue + '. ' : a.time ? a.time + ' · ' : ''}${a.patient}` }),
      el('div', { className: 'muted', textContent: [a.doctor, STATUS[a.status], a.followup ? 'إعادة' : 'كشف', due > 0 ? 'عليه ' + egp(due) : 'مدفوع', a.alerts && '⚠ ' + a.alerts].filter(Boolean).join(' · ') })],
    today && a.status === 'booked' && btn('حضر', () => cmd('arrive', { id: a.id }, (n) => toast('دوره ' + n)), 'primary'),
    due > 0 && btn('تحصيل', () => cmd('pay', { id: a.id }, (paid) => receipt(state.settings.shopName, [[a.patient, paid]], paid))),
    today && a.status === 'waiting' && btn('دخول', () => cmd('setStatus', { id: a.id, status: 'in' })),
    ['in', 'waiting', 'done'].includes(a.status) && mayTreat(a) && btn('الروشتة', () => visitSheet(a)),
    state.canSeeRecords && btn('الملف', () => showFile(a.patientId)),
    a.status === 'booked' && link('تذكير', a.reminder),
    a.status !== 'done' && (isOwner() || state.settings.cashierCanRefund || !a.paid) && btn('إلغاء', () => confirmThen('إلغاء حجز ' + a.patient, () => cmd('setStatus', { id: a.id, status: 'cancelled' })))];
}

async function patientsTab() {
  const found = await query('findPatients', { q });
  const box = el('input', { value: q, placeholder: 'اسم أو موبايل أو كود', ariaLabel: 'بحث', onchange: () => { q = box.value; render(); } });
  return [row(btn('مريض جديد', () => ask('مريض جديد', patientFields(), (v) => cmd('savePatient', v)), 'primary')), addDoctor(), box,
    list(found, (p) => [`${p.name} · ${p.phone} · كود ${p.code}`, state.doctors.length && btn('حجز', () => bookSheet(p)),
      state.canSeeRecords && btn('الملف', () => showFile(p.id)),
      btn('تعديل', () => ask(p.name, patientFields(p), (v) => cmd('savePatient', { id: p.id, ...v })))])];
}

async function daysTab() {
  const day = bookDay || state.today;
  const items = await query('dayList', { day });
  const pick = el('input', { type: 'date', value: day, ariaLabel: 'اليوم', onchange: () => { bookDay = pick.value; render(); } });
  return [pick, list(items, (a) => queueLine(a, day === state.today), 'مفيش حجوزات.')];
}

async function reportTab() {
  const r = await query('report', period);
  const pick = (name, label) => { const i = el('input', { type: 'date', value: r[name], onchange: () => { period = { ...period, [name]: i.value }; render(); } }); return el('label', {}, label, i); };
  return [row(pick('from', 'من'), pick('to', 'إلى')), list(r.doctors, (d) => `${d.name}: كشف ${d.exams} · إعادة ${d.followups} · تحصيل ${egp(d.collected)}`),
    row(btn('تنزيل Excel', () => downloadCsv('تقرير-العيادة', [['الدكتور', 'كشف', 'إعادة', 'التحصيل'], ...r.doctors.map((d) => [d.name, d.exams, d.followups, d.collected / 100])])))];
}

function settingsTab() {
  const s = state.settings;
  const f = (name, label, type) => ({ name, label, type, value: s[name] });
  const fields = (d = {}) => [{ name: 'name', label: 'اسم الدكتور', value: d.name }, { name: 'specialty', label: 'التخصص', value: d.specialty, optional: true },
    { name: 'fee', label: 'سعر الكشف', type: 'money', value: d.fee }, { name: 'followupFee', label: 'سعر الإعادة', type: 'money', value: d.followupFee ?? 0 },
    { name: 'user', label: 'حساب الدكتور على البرنامج', type: 'select', value: d.user ?? '', options: [['', 'بدون'], ...state.users.map((u) => [u.name, u.name])] }];
  return [title('الدكاترة'), row(btn('إضافة دكتور', () => ask('دكتور جديد', fields(), (v) => cmd('saveDoctor', v)), 'primary')),
    list(state.doctors, (d) => [`${d.name} · كشف ${egp(d.fee)} · إعادة ${egp(d.followupFee)}`, btn('تعديل', () => ask(d.name, fields(d), (v) => cmd('saveDoctor', { id: d.id, ...v })))]),
    el('a', { href: '/menu', target: '_blank', textContent: 'افتح شاشة الانتظار' }),
    settingsForm([f('shopName', 'اسم العيادة'), f('address', 'العنوان والتليفون على الروشتة'), f('freeFollowupDays', 'الإعادة خلال كام يوم', 'number'),
      f('payBeforeEntry', 'الدفع قبل الدخول للدكتور', 'checkbox'), f('receptionSeesRecords', 'الاستقبال يشوف الملف الطبي', 'checkbox'),
      f('cashierCanRefund', 'الاستقبال يرد فلوس الحجز الملغي', 'checkbox'), f('reminderMessage', 'رسالة التذكير: {clinic} {patient} {doctor} {date} {time}', 'area')])];
}

start({
  title: 'PlusAxis عيادة',
  tabs: [
    { id: 'queue', label: 'طابور النهارده', show: () => [addDoctor(), list(state.queue, queueLine, 'مفيش حد النهارده.')] },
    { id: 'patients', label: 'المرضى', show: patientsTab },
    { id: 'days', label: 'المواعيد', show: daysTab },
    { id: 'report', label: 'التقارير', owner: true, show: reportTab },
    { id: 'settings', label: 'الإعدادات', owner: true, show: settingsTab },
  ],
});
