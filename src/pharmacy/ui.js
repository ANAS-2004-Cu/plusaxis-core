const substitutes = (item) => item.ingredient && btn('بدائل', async () => {
  const found = await query('substitutes', { itemId: item.id });
  ask(`بدائل ${item.name} (${item.ingredient})`, [{ name: 'itemId', label: found.length ? 'اختار البديل' : 'مفيش بدائل مسجلة', type: 'select', optional: true,
    options: found.map((i) => [i.id, `${i.name} · ${egp(i.price)} · الرصيد ${i.qty}`]) }], (v) => {
    const chosen = found.find((i) => i.id === v.itemId);
    if (chosen) { addToBasket(chosen); render(); }
  });
});

start({
  title: 'PlusAxis صيدلية',
  tabs: [
    { id: 'sell', label: 'البيع', show: () => sellTab(substitutes) },
    { id: 'stock', label: 'المخزون', show: () => stockTab({ pharmacy: true }) },
    { id: 'alerts', label: 'الصلاحية والنواقص', show: alertsTab },
    { id: 'invoices', label: 'الفواتير', show: invoicesTab },
    { id: 'reports', label: 'التقارير', owner: true, show: reportsTab },
    { id: 'settings', label: 'الإعدادات', owner: true, show: () => retailSettings() },
  ],
});
