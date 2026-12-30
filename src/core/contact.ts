// Egyptian dates, phone numbers and WhatsApp links.
const cairo = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' });
export const dayOf = (at: number) => cairo.format(at); // YYYY-MM-DD
export const monthOf = (at: number) => dayOf(at).slice(0, 7);

export const latinDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).trim();

export function egyptPhone(value: unknown, label: string, required: boolean): string {
  const phone = latinDigits(String(value ?? '')).replace(/[\s-]/g, '');
  if (!phone && !required) return '';
  if (!/^01\d{9}$/.test(phone)) throw new Error(`${label}: رقم موبايل مصري من 11 رقم`);
  return phone;
}

/** Opens WhatsApp with the message written; a person presses send. */
export const whatsappLink = (phone: string, message: string) => `https://wa.me/2${phone}?text=${encodeURIComponent(message)}`;

export const pounds = (p: number) => `${(p / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })} ج`;
export const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
