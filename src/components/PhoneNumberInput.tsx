import React from 'react';
import { COUNTRY_CODES } from '../utils/phone';

interface PhoneNumberInputProps {
  id?: string;
  dialCode: string;
  localNumber: string;
  onDialCodeChange: (dial: string) => void;
  onLocalNumberChange: (val: string) => void;
  placeholder?: string;
}

export const PhoneNumberInput: React.FC<PhoneNumberInputProps> = ({
  id = 'phone-input',
  dialCode,
  localNumber,
  onDialCodeChange,
  onLocalNumberChange,
  placeholder = '501234567',
}) => {
  return (
    <div dir="ltr" className="flex gap-2">
      <select
        aria-label="رمز الدولة"
        value={dialCode}
        onChange={(e) => onDialCodeChange(e.target.value)}
        className="h-11 w-[138px] shrink-0 rounded-xl border border-white/[0.1] bg-[#0F1114] px-2.5 text-xs text-[#F2F4F7] focus:border-[#E07A2F] focus:outline-none"
      >
        {COUNTRY_CODES.map((c) => (
          <option key={c.code} value={c.dial}>
            {c.dial} · {c.code}
          </option>
        ))}
      </select>
      <input
        id={id}
        type="tel"
        inputMode="tel"
        maxLength={20}
        value={localNumber}
        onChange={(e) => onLocalNumberChange(e.target.value)}
        placeholder={placeholder}
        className="h-11 min-w-0 flex-1 rounded-xl border border-white/[0.1] bg-[#0F1114] px-3.5 font-mono text-sm text-[#F2F4F7] placeholder:text-[#5B6370] focus:border-[#E07A2F] focus:outline-none tabular-nums"
      />
    </div>
  );
};
