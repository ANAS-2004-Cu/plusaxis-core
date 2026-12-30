start({
  title: 'PlusAxis مخازن',
  tabs: [
    { id: 'stock', label: 'المخزون', show: () => stockTab() },
    { id: 'sell', label: 'البيع', show: () => sellTab() },
    { id: 'alerts', label: 'التنبيهات', show: alertsTab },
    { id: 'invoices', label: 'الفواتير', show: invoicesTab },
    { id: 'reports', label: 'التقارير', owner: true, show: reportsTab },
    { id: 'settings', label: 'الإعدادات', owner: true, show: () => retailSettings() },
  ],
});
