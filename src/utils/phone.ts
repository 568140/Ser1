export interface CountryCodeOption {
  code: string;
  dial: string;
  label: string;
}

export const COUNTRY_CODES: CountryCodeOption[] = [
  { code: 'SA', dial: '+966', label: 'السعودية (+966)' },
  { code: 'EG', dial: '+20', label: 'مصر (+20)' },
  { code: 'AE', dial: '+971', label: 'الإمارات (+971)' },
  { code: 'JO', dial: '+962', label: 'الأردن (+962)' },
  { code: 'KW', dial: '+965', label: 'الكويت (+965)' },
  { code: 'QA', dial: '+974', label: 'قطر (+974)' },
  { code: 'BH', dial: '+973', label: 'البحرين (+973)' },
  { code: 'OM', dial: '+968', label: 'عُمان (+968)' },
  { code: 'IQ', dial: '+964', label: 'العراق (+964)' },
  { code: 'YE', dial: '+967', label: 'اليمن (+967)' },
  { code: 'SY', dial: '+963', label: 'سوريا (+963)' },
  { code: 'LB', dial: '+961', label: 'لبنان (+961)' },
  { code: 'PS', dial: '+970', label: 'فلسطين (+970)' },
  { code: 'MA', dial: '+212', label: 'المغرب (+212)' },
  { code: 'DZ', dial: '+213', label: 'الجزائر (+213)' },
  { code: 'TN', dial: '+216', label: 'تونس (+216)' },
  { code: 'LY', dial: '+218', label: 'ليبيا (+218)' },
  { code: 'SD', dial: '+249', label: 'السودان (+249)' },
  { code: 'TR', dial: '+90', label: 'تركيا (+90)' },
  { code: 'GB', dial: '+44', label: 'بريطانيا (+44)' },
  { code: 'US', dial: '+1', label: 'أمريكا/كندا (+1)' },
];

const ARABIC_DIGITS: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

export function toAsciiDigits(raw: string): string {
  return raw
    .split('')
    .map((ch) => ARABIC_DIGITS[ch] ?? ch)
    .join('');
}

/**
 * Normalizes a country dial code + local phone input into strict E.164 format.
 * Also supports users pasting a full international number starting with + or 00.
 */
export function normalizePhoneE164(dialCode: string, localInput: string): string | null {
  const cleanedLocal = toAsciiDigits(localInput).replace(/[^\d+]/g, '');
  if (!cleanedLocal) return null;

  let full = '';
  if (cleanedLocal.startsWith('+')) {
    full = cleanedLocal;
  } else if (cleanedLocal.startsWith('00')) {
    full = '+' + cleanedLocal.slice(2);
  } else {
    const cleanDial = '+' + toAsciiDigits(dialCode).replace(/\D/g, '');
    const strippedLocal = cleanedLocal.replace(/^0+/, '');
    if (!strippedLocal) return null;
    full = cleanDial + strippedLocal;
  }

  // Validate strict E.164: + followed by 7 to 15 digits starting with 1-9
  if (!/^\+[1-9][0-9]{6,14}$/.test(full)) {
    return null;
  }
  return full;
}

export function formatPhoneDisplay(e164: string): string {
  const match = COUNTRY_CODES.find((c) => e164.startsWith(c.dial));
  if (!match) return e164;
  const rest = e164.slice(match.dial.length);
  const grouped = rest.replace(/(\d{3})(?=\d)/g, '$1 ');
  return `${match.dial} ${grouped}`;
}

export async function hashPhoneNumber(e164Phone: string): Promise<string> {
  const encoded = new TextEncoder().encode(`cv_phone_v1:${e164Phone}`);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  const bytes = new Uint8Array(digest);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
