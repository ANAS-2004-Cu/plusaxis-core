// Every business rule a center can choose. The owner changes these from the settings page.
export type FirstMonth = 'full' | 'prorated' | 'half' | 'free';
export type LastMonth = 'full' | 'prorated' | 'none';

export type Settings = {
  centerName: string;
  firstMonth: FirstMonth;
  /** For 'half' and 'free': joining after this day of the month gets the reduction. */
  cutoffDay: number;
  lastMonth: LastMonth;
  debtBlocksEntry: boolean;
  debtLimit: number;
  cashierCanDiscount: boolean;
  cashierCanStop: boolean;
  cashierCanVoid: boolean;
  cashierSeesCash: boolean;
  cashierCanEditStudents: boolean;
  absenceMessage: string;
  dueMessage: string;
};

export const DEFAULTS: Settings = {
  centerName: 'السنتر',
  firstMonth: 'full',
  cutoffDay: 15,
  lastMonth: 'full',
  debtBlocksEntry: false,
  debtLimit: 0,
  cashierCanDiscount: false,
  cashierCanStop: false,
  cashierCanVoid: false,
  cashierSeesCash: false,
  cashierCanEditStudents: true,
  absenceMessage: '{center}: نحيط سيادتكم علمًا بغياب {student} عن حصة {group} يوم {date}.',
  dueMessage: '{center}: نذكّر سيادتكم بمبلغ {amount} جنيه متأخر على {student} في {group}.',
};

export function checkSettings(input: Record<string, unknown>, current: Settings): Settings {
  const next: any = { ...current };
  for (const [key, fallback] of Object.entries(DEFAULTS)) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== typeof fallback) throw new Error('قيمة غير صحيحة في الإعدادات');
    next[key] = typeof value === 'string' ? value.trim() : value;
  }
  if (!['full', 'prorated', 'half', 'free'].includes(next.firstMonth)) throw new Error('اختيار أول شهر غير صحيح');
  if (!['full', 'prorated', 'none'].includes(next.lastMonth)) throw new Error('اختيار آخر شهر غير صحيح');
  if (!Number.isInteger(next.cutoffDay) || next.cutoffDay < 1 || next.cutoffDay > 31) throw new Error('اليوم من 1 إلى 31');
  if (!Number.isSafeInteger(next.debtLimit) || next.debtLimit < 0) throw new Error('حد المتأخرات غير صحيح');
  if (!next.centerName || next.centerName.length > 60) throw new Error('اسم السنتر مطلوب');
  for (const m of [next.absenceMessage, next.dueMessage]) if (!m || m.length > 300) throw new Error('الرسالة مطلوبة ولحد 300 حرف');
  return next;
}

export const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (all, key) => values[key] ?? all);

const daysIn = (day: string) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).getUTCDate();
// Parts of a month are rounded up to whole pounds, never above the full fee.
const share = (fee: number, part: number, whole: number) => Math.min(fee, Math.ceil((fee * part) / whole / 100) * 100);

/** `day` is YYYY-MM-DD. */
export function firstMonthFee(s: Settings, fee: number, day: string): number {
  const d = Number(day.slice(8));
  if (s.firstMonth === 'prorated') return share(fee, daysIn(day) - d + 1, daysIn(day));
  if (s.firstMonth === 'half' && d > s.cutoffDay) return share(fee, 1, 2);
  if (s.firstMonth === 'free' && d > s.cutoffDay) return 0;
  return fee;
}

/** What the month of stopping costs, given what that month would cost if the student stayed. */
export function lastMonthFee(s: Settings, fee: number, monthCharge: number, joinedDay: number, day: string): number {
  if (s.lastMonth === 'none') return 0;
  if (s.lastMonth === 'prorated') return Math.min(monthCharge, share(fee, Number(day.slice(8)) - joinedDay + 1, daysIn(day)));
  return monthCharge;
}
