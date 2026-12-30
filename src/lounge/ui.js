const stationFields = (s = {}) => [{ name: 'name', label: 'اسم الجهاز', value: s.name }, { name: 'ratePerHour', label: 'سعر الساعة', type: 'money', value: s.ratePerHour }];

function lounge() {
  const free = state.stations.filter((s) => !s.play);
  const cards = state.stations.map((st) => {
    const p = st.play;
    return el('div', { className: 'card' + (p ? ' busy' : '') },
      el('strong', { textContent: st.name }),
      el('div', { className: 'muted', textContent: egp(p ? p.ratePerHour : st.ratePerHour) + ' / ساعة' }),
      el('div', { className: 'time', textContent: p ? '' : 'فاضي' }),
      p && el('div', { className: 'muted bill' }),
      row(
        !p && btn('ابدأ', () => cmd('start', { stationId: st.id }), 'primary'),
        p && btn('إنهاء وتحصيل', () => cmd('end', { playId: p.id }, (total) =>
          ask('المطلوب ' + egp(total), [{ name: 'print', label: 'اطبع إيصال', type: 'checkbox' }], (v) => v.print && receipt(state.settings.shopName, [[st.name, total]], total))), 'primary'),
        p && btn('طلب', () => ask('طلب على ' + st.name, [{ name: 'name', label: 'الصنف' }, { name: 'price', label: 'السعر', type: 'money' }, { name: 'qty', label: 'الكمية', type: 'number', value: 1 }], (v) => cmd('order', { playId: p.id, ...v }))),
        p && free.length > 0 && btn('نقل', () => ask('نقل من ' + st.name, [{ name: 'stationId', label: 'على جهاز', type: 'select', options: free.map((s) => [s.id, s.name]) }], (v) => cmd('move', { playId: p.id, ...v }))),
      ));
  });
  return [
    state.stations.length ? el('div', { className: 'grid' }, cards) : note('ضيف الأجهزة من تبويب الأجهزة.'),
    title('آخر الفواتير'),
    list(state.recent, (r) => [`${r.station} · ${egp(r.total)}${r.voided ? ' · ملغية' : ''}`,
      isOwner() && !r.voided && btn('إلغاء', () => ask('إلغاء فاتورة', [{ name: 'reason', label: 'السبب' }], (v) => cmd('voidPlay', { playId: r.id, ...v })))]),
  ];
}

const product_ = {
  title: 'PlusAxis المحل',
  tabs: [
    { id: 'floor', label: 'الأجهزة', show: lounge },
    { id: 'setup', label: 'الإعدادات', owner: true, show: () => [
      row(btn('إضافة جهاز', () => ask('جهاز جديد', stationFields(), (v) => cmd('saveStation', v)), 'primary')),
      list(state.stations, (s) => [`${s.name} · ${egp(s.ratePerHour)}`, btn('تعديل', () => ask(s.name, stationFields(s), (v) => cmd('saveStation', { id: s.id, ...v })))]),
      settingsForm([{ name: 'shopName', label: 'اسم المحل', value: state.settings.shopName },
        { name: 'minimumMinutes', label: 'أقل مدة محاسبة بالدقايق', type: 'number', value: state.settings.minimumMinutes },
        { name: 'roundTo', label: 'تقريب حساب الوقت لأقرب (جنيه)', type: 'money', value: state.settings.roundTo }]),
    ] },
  ],
};

// Only the timers change every second; the amount shown is an estimate, the hub computes the real one.
setInterval(() => {
  if (!state?.stations || !token) return;
  document.querySelectorAll('.grid .card').forEach((node, i) => {
    const p = state.stations[i]?.play;
    if (!p) return;
    const sec = Math.max(0, Math.floor((Date.now() + skew - p.startedAt) / 1000));
    const orders = p.orders.reduce((s, o) => s + o.price * o.qty, 0);
    node.querySelector('.time').textContent = [sec / 3600, (sec / 60) % 60, sec % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':');
    node.querySelector('.bill').textContent = 'حوالي ' + egp(Math.ceil((Math.ceil(sec / 60) * p.ratePerHour) / 60) + (p.carried ?? 0) + orders);
  });
}, 1000);
start(product_);
