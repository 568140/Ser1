import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Delete, History, X } from 'lucide-react';
import { evaluateBasicExpression, toggleLastNumberSign } from '../utils/mathEval';
import { readCalcHistory, writeCalcHistory } from '../services/localPrefs';
import type { MathEntry, UnlockTrigger } from '../types/appTypes';

interface CalculatorViewProps {
  triggerMode: UnlockTrigger;
  onAttemptUnlock: (expression: string) => Promise<boolean>;
  onRegisterBackHandler?: (handler: (() => boolean) | null) => void;
}

const OPERATORS = new Set(['+', '−', '×', '÷']);

function toDisplayOp(key: string): string {
  if (key === '/') return '÷';
  if (key === '*') return '×';
  if (key === '-') return '−';
  return key;
}

interface CalcKeyButtonProps {
  id: string;
  className: string;
  ariaLabel?: string;
  onPress: (id: string) => void;
  pointerDownTimesRef: React.MutableRefObject<Map<string, number>>;
  children: React.ReactNode;
}

const CalcKeyButton = memo<CalcKeyButtonProps>(({
  id,
  className,
  ariaLabel,
  onPress,
  pointerDownTimesRef,
  children,
}) => {
  const clearPressed = (el: HTMLButtonElement) => {
    if (el.dataset.pressed) {
      delete el.dataset.pressed;
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pointerDownTimesRef.current.set(id, performance.now());
    e.currentTarget.dataset.pressed = 'true';
    onPress(id);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    clearPressed(e.currentTarget);
  };

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    const lastAt = pointerDownTimesRef.current.get(id) ?? 0;
    const elapsed = performance.now() - lastAt;
    // Skip synthetic click paired with a recent pointerdown to avoid double input
    if (e.detail !== 0 ? elapsed < 700 : elapsed < 400) return;
    onPress(id);
  };

  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onPointerLeave={handlePointerEnd}
      onClick={handleClick}
      className={className}
    >
      {children}
    </button>
  );
});
CalcKeyButton.displayName = 'CalcKeyButton';

interface CalculatorKeypadProps {
  onKeyPress: (keyId: string) => void;
  pointerDownTimesRef: React.MutableRefObject<Map<string, number>>;
}

const DIGIT_KEY_CLASS =
  'calc-key flex h-16 items-center justify-center rounded-2xl bg-[#1E2228] font-mono text-2xl font-medium text-[#F2F4F7] hover:bg-[#262B33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E07A2F] tabular-nums';
const UTIL_KEY_CLASS =
  'calc-key flex h-16 items-center justify-center rounded-2xl bg-[#252A32] text-[#F2F4F7] hover:bg-[#2E343E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E07A2F]';
const OP_KEY_CLASS =
  'calc-key flex h-16 items-center justify-center rounded-2xl bg-[#2B221D] font-mono text-2xl font-medium text-[#F3A161] hover:bg-[#3A2C24] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E07A2F]';

const CalculatorKeypad = memo<CalculatorKeypadProps>(({ onKeyPress, pointerDownTimesRef }) => (
  <div
    dir="ltr"
    className="grid grid-cols-4 gap-3 p-5 pb-7 sm:gap-3 sm:p-6"
  >
    <CalcKeyButton
      id="AC"
      onPress={onKeyPress}
      pointerDownTimesRef={pointerDownTimesRef}
      className="calc-key flex h-16 items-center justify-center rounded-2xl bg-[#252A32] text-lg font-medium text-[#E07A2F] hover:bg-[#2E343E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E07A2F]"
    >
      AC
    </CalcKeyButton>
    <CalcKeyButton
      id="BACK"
      ariaLabel="حذف"
      onPress={onKeyPress}
      pointerDownTimesRef={pointerDownTimesRef}
      className={UTIL_KEY_CLASS}
    >
      <Delete className="h-5 w-5" />
    </CalcKeyButton>
    <CalcKeyButton
      id="%"
      onPress={onKeyPress}
      pointerDownTimesRef={pointerDownTimesRef}
      className={`${UTIL_KEY_CLASS} font-mono text-xl font-medium`}
    >
      %
    </CalcKeyButton>
    <CalcKeyButton
      id="÷"
      onPress={onKeyPress}
      pointerDownTimesRef={pointerDownTimesRef}
      className={OP_KEY_CLASS}
    >
      ÷
    </CalcKeyButton>

    {['7', '8', '9'].map((digit) => (
      <CalcKeyButton
        key={digit}
        id={digit}
        onPress={onKeyPress}
        pointerDownTimesRef={pointerDownTimesRef}
        className={DIGIT_KEY_CLASS}
      >
        {digit}
      </CalcKeyButton>
    ))}
    <CalcKeyButton
      id="×"
      onPress={onKeyPress}
      pointerDownTimesRef={pointerDownTimesRef}
      className={OP_KEY_CLASS}
    >
      ×
    </CalcKeyButton>

    {['4', '5', '6'].map((digit) => (
      <CalcKeyButton
        key={digit}
        id={digit}
        onPress={onKeyPress}
        pointerDownTimesRef={pointerDownTimesRef}
        className={DIGIT_KEY_CLASS}
      >
        {digit}
      </CalcKeyButton>
    ))}
    <CalcKeyButton
      id="−"
      onPress={onKeyPress}
      pointerDownTimesRef={pointerDownTimesRef}
      className={OP_KEY_CLASS}
    >
      −
    </CalcKeyButton>

    {['1', '2', '3'].map((digit) => (
      <CalcKeyButton
        key={digit}
        id={digit}
        onPress={onKeyPress}
        pointerDownTimesRef={pointerDownTimesRef}
        className={DIGIT_KEY_CLASS}
      >
        {digit}
      </CalcKeyButton>
    ))}
    <CalcKeyButton
      id="+"
      onPress={onKeyPress}
      pointerDownTimesRef={pointerDownTimesRef}
      className={OP_KEY_CLASS}
    >
      +
    </CalcKeyButton>

    <CalcKeyButton
      id="SIGN"
      onPress={onKeyPress}
      pointerDownTimesRef={pointerDownTimesRef}
      className="calc-key flex h-16 items-center justify-center rounded-2xl bg-[#1E2228] font-mono text-xl font-medium text-[#C5CCD6] hover:bg-[#262B33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E07A2F]"
    >
      ±
    </CalcKeyButton>
    <CalcKeyButton
      id="0"
      onPress={onKeyPress}
      pointerDownTimesRef={pointerDownTimesRef}
      className={DIGIT_KEY_CLASS}
    >
      0
    </CalcKeyButton>
    <CalcKeyButton
      id="."
      onPress={onKeyPress}
      pointerDownTimesRef={pointerDownTimesRef}
      className="calc-key flex h-16 items-center justify-center rounded-2xl bg-[#1E2228] font-mono text-2xl font-medium text-[#F2F4F7] hover:bg-[#262B33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E07A2F]"
    >
      .
    </CalcKeyButton>
    <CalcKeyButton
      id="="
      ariaLabel="يساوي"
      onPress={onKeyPress}
      pointerDownTimesRef={pointerDownTimesRef}
      className="calc-key flex h-16 items-center justify-center rounded-2xl bg-[#E07A2F] font-mono text-2xl font-semibold text-[#0F1114] hover:bg-[#EE893F] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
    >
      =
    </CalcKeyButton>
  </div>
));
CalculatorKeypad.displayName = 'CalculatorKeypad';

export const CalculatorView: React.FC<CalculatorViewProps> = ({
  triggerMode,
  onAttemptUnlock,
  onRegisterBackHandler,
}) => {
  const [expression, setExpression] = useState<string>('0');
  const [prevFormula, setPrevFormula] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState<boolean>(false);
  const [history, setHistory] = useState<MathEntry[]>(() => readCalcHistory());

  // Mirror hot state in refs so rapid taps never suffer stale closures or re-render churn
  const expressionRef = useRef<string>('0');
  const prevFormulaRef = useRef<string>('');
  const justEvaluatedRef = useRef<boolean>(false);
  const errorMsgRef = useRef<string | null>(null);
  const historyOpenRef = useRef<boolean>(false);
  const historyRef = useRef<MathEntry[]>(history);
  const triggerModeRef = useRef<UnlockTrigger>(triggerMode);
  const onAttemptUnlockRef = useRef(onAttemptUnlock);
  const lastEqualsExprRef = useRef<string | null>(null);
  const lastEqualsTimeRef = useRef<number>(0);
  const pointerDownTimesRef = useRef<Map<string, number>>(new Map());

  triggerModeRef.current = triggerMode;
  onAttemptUnlockRef.current = onAttemptUnlock;
  historyOpenRef.current = historyOpen;
  historyRef.current = history;

  useEffect(() => {
    if (!onRegisterBackHandler) return undefined;
    const handler = () => {
      if (historyOpenRef.current) {
        setHistoryOpen(false);
        return true;
      }
      return false;
    };
    onRegisterBackHandler(handler);
    return () => onRegisterBackHandler(null);
  }, [onRegisterBackHandler]);

  const updateExpression = useCallback((next: string) => {
    if (expressionRef.current === next) return;
    expressionRef.current = next;
    setExpression(next);
  }, []);

  const updatePrevFormula = useCallback((next: string) => {
    if (prevFormulaRef.current === next) return;
    prevFormulaRef.current = next;
    setPrevFormula(next);
  }, []);

  const clearErrorIfAny = useCallback(() => {
    if (errorMsgRef.current !== null) {
      errorMsgRef.current = null;
      setErrorMsg(null);
    }
  }, []);

  const persistHistory = useCallback((next: MathEntry[]) => {
    historyRef.current = next;
    setHistory(next);
    writeCalcHistory(next);
  }, []);

  const handleClearAll = useCallback(() => {
    updateExpression('0');
    updatePrevFormula('');
    justEvaluatedRef.current = false;
    clearErrorIfAny();
    lastEqualsExprRef.current = null;
  }, [clearErrorIfAny, updateExpression, updatePrevFormula]);

  const handleBackspace = useCallback(() => {
    clearErrorIfAny();
    lastEqualsExprRef.current = null;
    if (justEvaluatedRef.current) {
      justEvaluatedRef.current = false;
      updateExpression('0');
      return;
    }
    const curr = expressionRef.current;
    const next = curr.length <= 1 ? '0' : curr.slice(0, -1);
    updateExpression(next);
  }, [clearErrorIfAny, updateExpression]);

  const handleDigit = useCallback(
    (digit: string) => {
      clearErrorIfAny();
      lastEqualsExprRef.current = null;
      if (justEvaluatedRef.current) {
        justEvaluatedRef.current = false;
        updatePrevFormula('');
        updateExpression(digit);
        return;
      }
      const curr = expressionRef.current;
      if (curr.length >= 28) return;
      updateExpression(curr === '0' ? digit : curr + digit);
    },
    [clearErrorIfAny, updateExpression, updatePrevFormula],
  );

  const handleDecimal = useCallback(() => {
    clearErrorIfAny();
    lastEqualsExprRef.current = null;
    if (justEvaluatedRef.current) {
      justEvaluatedRef.current = false;
      updatePrevFormula('');
      updateExpression('0.');
      return;
    }
    const curr = expressionRef.current;
    const segments = curr.split(/[+−×÷]/);
    const activeSegment = segments[segments.length - 1] ?? '';
    if (activeSegment.includes('.')) return;
    if (activeSegment === '' || activeSegment.endsWith('%')) {
      updateExpression(curr + '0.');
    } else {
      updateExpression(curr + '.');
    }
  }, [clearErrorIfAny, updateExpression, updatePrevFormula]);

  const handleOperator = useCallback(
    (op: string) => {
      clearErrorIfAny();
      lastEqualsExprRef.current = null;
      justEvaluatedRef.current = false;
      const curr = expressionRef.current;
      if (curr === '0' && op === '−') {
        updateExpression('−');
        return;
      }
      const lastChar = curr[curr.length - 1];
      if (OPERATORS.has(lastChar)) {
        updateExpression(curr.slice(0, -1) + op);
        return;
      }
      if (curr.length >= 28) return;
      updateExpression(curr + op);
    },
    [clearErrorIfAny, updateExpression],
  );

  const handlePercent = useCallback(() => {
    clearErrorIfAny();
    lastEqualsExprRef.current = null;
    justEvaluatedRef.current = false;
    const curr = expressionRef.current;
    const lastChar = curr[curr.length - 1];
    if (!lastChar || OPERATORS.has(lastChar) || lastChar === '%' || lastChar === '.') return;
    updateExpression(curr + '%');
  }, [clearErrorIfAny, updateExpression]);

  const handleToggleSign = useCallback(() => {
    clearErrorIfAny();
    lastEqualsExprRef.current = null;
    justEvaluatedRef.current = false;
    updateExpression(toggleLastNumberSign(expressionRef.current));
  }, [clearErrorIfAny, updateExpression]);

  const handleEquals = useCallback(async () => {
    const rawExpr = expressionRef.current;
    const now = Date.now();
    const mode = triggerModeRef.current;

    if (mode === 'equals') {
      const unlocked = await onAttemptUnlockRef.current(rawExpr);
      if (unlocked) {
        updateExpression('0');
        updatePrevFormula('');
        justEvaluatedRef.current = false;
        clearErrorIfAny();
        return;
      }
    } else if (mode === 'double_equals') {
      const isSecondPress =
        justEvaluatedRef.current &&
        lastEqualsExprRef.current !== null &&
        now - lastEqualsTimeRef.current < 2500;
      if (isSecondPress && lastEqualsExprRef.current) {
        const unlocked = await onAttemptUnlockRef.current(lastEqualsExprRef.current);
        if (unlocked) {
          updateExpression('0');
          updatePrevFormula('');
          justEvaluatedRef.current = false;
          clearErrorIfAny();
          lastEqualsExprRef.current = null;
          return;
        }
      }
    }

    const result = evaluateBasicExpression(rawExpr);
    if (!result.ok) {
      errorMsgRef.current = result.error;
      setErrorMsg(result.error);
      justEvaluatedRef.current = true;
      lastEqualsExprRef.current = rawExpr;
      lastEqualsTimeRef.current = now;
      return;
    }

    updatePrevFormula(`${rawExpr} =`);
    updateExpression(result.value);
    clearErrorIfAny();
    justEvaluatedRef.current = true;
    lastEqualsExprRef.current = rawExpr;
    lastEqualsTimeRef.current = now;

    if (rawExpr !== result.value && /[+−×÷%]/.test(rawExpr)) {
      const entry: MathEntry = {
        id: `${now}`,
        expression: rawExpr,
        result: result.value,
        at: now,
      };
      persistHistory([entry, ...historyRef.current].slice(0, 30));
    }
  }, [clearErrorIfAny, persistHistory, updateExpression, updatePrevFormula]);

  const handleKeyPress = useCallback(
    (keyId: string) => {
      if (keyId.length === 1 && keyId >= '0' && keyId <= '9') {
        handleDigit(keyId);
      } else if (keyId === '.') {
        handleDecimal();
      } else if (OPERATORS.has(keyId)) {
        handleOperator(keyId);
      } else if (keyId === '%') {
        handlePercent();
      } else if (keyId === 'AC') {
        handleClearAll();
      } else if (keyId === 'BACK') {
        handleBackspace();
      } else if (keyId === 'SIGN') {
        handleToggleSign();
      } else if (keyId === '=') {
        void handleEquals();
      }
    },
    [
      handleBackspace,
      handleClearAll,
      handleDecimal,
      handleDigit,
      handleEquals,
      handleOperator,
      handlePercent,
      handleToggleSign,
    ],
  );

  // Register global keyboard listener once — zero teardown/rebind overhead on digit entry
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key;
      if (/^[0-9]$/.test(key)) {
        e.preventDefault();
        handleDigit(key);
      } else if (key === '.') {
        e.preventDefault();
        handleDecimal();
      } else if (key === '+' || key === '-' || key === '*' || key === '/') {
        e.preventDefault();
        handleOperator(toDisplayOp(key));
      } else if (key === '%') {
        e.preventDefault();
        handlePercent();
      } else if (key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      } else if (key === 'Escape') {
        e.preventDefault();
        if (historyOpenRef.current) {
          setHistoryOpen(false);
        } else {
          handleClearAll();
        }
      } else if (key === 'Enter' || key === '=') {
        e.preventDefault();
        void handleEquals();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleBackspace,
    handleClearAll,
    handleDecimal,
    handleDigit,
    handleEquals,
    handleOperator,
    handlePercent,
  ]);

  const readoutText = errorMsg ?? expression;
  const readoutSizeClass =
    readoutText.length > 16
      ? 'text-2xl sm:text-3xl'
      : readoutText.length > 11
        ? 'text-3xl sm:text-4xl'
        : 'text-5xl sm:text-[3.5rem]';

  return (
    <div className="flex min-h-dvh w-full flex-col bg-[#0F1114] text-[#F2F4F7] sm:items-center sm:justify-center sm:p-6">
      <div className="relative flex h-dvh w-full flex-col bg-[#14171B] sm:h-auto sm:max-w-[400px] sm:rounded-[28px] sm:border sm:border-white/[0.08] sm:bg-[#16191E] sm:shadow-2xl sm:shadow-black/50">
        {/* Top bar — pure calculator identity */}
        <header className="flex items-center justify-between px-5 pt-4 pb-2 sm:px-6 sm:pt-5">
          <span className="text-sm font-medium tracking-wide text-[#8E96A4] whitespace-nowrap">
            آلة حاسبة
          </span>
          <button
            type="button"
            onClick={() => setHistoryOpen((prev) => !prev)}
            aria-label="سجل العمليات"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-[#8E96A4] transition-colors hover:bg-white/[0.06] hover:text-[#F2F4F7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E07A2F]"
          >
            {historyOpen ? <X className="h-[18px] w-[18px]" /> : <History className="h-[18px] w-[18px]" />}
          </button>
        </header>

        {/* Display Area */}
        <div
          dir="ltr"
          className="flex flex-1 flex-col justify-end px-6 pb-5 pt-8 text-right sm:min-h-[156px] sm:flex-none sm:pb-6"
        >
          <div className="min-h-[24px] truncate font-mono text-sm text-[#8E96A4] tabular-nums">
            {prevFormula}
          </div>
          <div
            className={`mt-1 break-all font-mono font-medium leading-tight tracking-tight tabular-nums ${readoutSizeClass} ${
              errorMsg ? 'text-[#E07A2F]' : 'text-[#F2F4F7]'
            }`}
            aria-live="polite"
          >
            {readoutText}
          </div>
        </div>

        {/* Hairline divider */}
        <div className="mx-5 h-px bg-white/[0.07] sm:mx-6" />

        {/* Memoized Keypad — zero re-renders on digit entry */}
        <CalculatorKeypad
          onKeyPress={handleKeyPress}
          pointerDownTimesRef={pointerDownTimesRef}
        />

        {/* History Overlay Panel (strictly real math entries) */}
        {historyOpen && (
          <div className="absolute inset-x-0 bottom-0 top-[60px] z-20 flex flex-col rounded-b-[28px] bg-[#16191E]/95 backdrop-blur-md animate-view-in">
            <div className="flex items-center justify-between border-b border-white/[0.07] px-6 py-3.5">
              <h2 className="text-sm font-semibold text-[#F2F4F7]">سجل العمليات</h2>
              {history.length > 0 && (
                <button
                  type="button"
                  onClick={() => persistHistory([])}
                  className="text-xs font-medium text-[#E07A2F] hover:text-[#EE893F]"
                >
                  مسح السجل
                </button>
              )}
            </div>
            <div className="flex-1 overflow-y-auto px-4 py-3">
              {history.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center py-12 text-center text-sm text-[#8E96A4]">
                  لا توجد عمليات محفوظة بعد
                </div>
              ) : (
                <ul className="space-y-1">
                  {history.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        dir="ltr"
                        onClick={() => {
                          clearErrorIfAny();
                          updateExpression(item.result);
                          updatePrevFormula(`${item.expression} =`);
                          justEvaluatedRef.current = true;
                          lastEqualsExprRef.current = null;
                          setHistoryOpen(false);
                        }}
                        className="flex w-full flex-col items-end rounded-xl px-3 py-2.5 text-right transition-colors hover:bg-white/[0.05]"
                      >
                        <span className="font-mono text-xs text-[#8E96A4] tabular-nums">
                          {item.expression}
                        </span>
                        <span className="mt-0.5 font-mono text-lg font-medium text-[#F2F4F7] tabular-nums">
                          = {item.result}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
