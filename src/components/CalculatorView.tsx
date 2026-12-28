import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Delete, History, X } from 'lucide-react';
import { evaluateBasicExpression, toggleLastNumberSign } from '../utils/mathEval';
import { readCalcHistory, writeCalcHistory } from '../services/localPrefs';
import type { MathEntry, UnlockTrigger } from '../types/appTypes';

interface CalculatorViewProps {
  triggerMode: UnlockTrigger;
  onAttemptUnlock: (expression: string) => Promise<boolean>;
}

const OPERATORS = new Set(['+', '−', '×', '÷']);

function toDisplayOp(key: string): string {
  if (key === '/') return '÷';
  if (key === '*') return '×';
  if (key === '-') return '−';
  return key;
}

interface CalcKeyProps {
  onPress: () => void;
  className: string;
  ariaLabel?: string;
  children: React.ReactNode;
}

/**
 * Triggers immediately on pointerdown (touchstart/mousedown) for natural,
 * instant mobile calculator response without waiting for finger lift or
 * double-tap zoom delays, while preserving keyboard activation via click.
 */
const CalcKey: React.FC<CalcKeyProps> = ({ onPress, className, ariaLabel, children }) => {
  const [pressed, setPressed] = useState(false);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    setPressed(true);
    onPress();
  };

  const handleRelease = () => {
    setPressed(false);
  };

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    // Pointer taps already executed on pointerdown; only run click for keyboard activation
    if (e.detail !== 0) return;
    onPress();
  };

  return (
    <button
      type="button"
      data-pressed={pressed ? 'true' : undefined}
      onPointerDown={handlePointerDown}
      onPointerUp={handleRelease}
      onPointerCancel={handleRelease}
      onPointerLeave={handleRelease}
      onClick={handleClick}
      aria-label={ariaLabel}
      className={className}
    >
      {children}
    </button>
  );
};

export const CalculatorView: React.FC<CalculatorViewProps> = ({
  triggerMode,
  onAttemptUnlock,
}) => {
  const [expression, setExpression] = useState<string>('0');
  const [prevFormula, setPrevFormula] = useState<string>('');
  const [justEvaluated, setJustEvaluated] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState<boolean>(false);
  const [history, setHistory] = useState<MathEntry[]>(() => readCalcHistory());
  const lastEqualsExprRef = useRef<string | null>(null);
  const lastEqualsTimeRef = useRef<number>(0);

  const persistHistory = useCallback((next: MathEntry[]) => {
    setHistory(next);
    writeCalcHistory(next);
  }, []);

  const handleClearAll = useCallback(() => {
    setExpression('0');
    setPrevFormula('');
    setJustEvaluated(false);
    setErrorMsg(null);
    lastEqualsExprRef.current = null;
  }, []);

  const handleBackspace = useCallback(() => {
    setErrorMsg(null);
    lastEqualsExprRef.current = null;
    if (justEvaluated) {
      setExpression('0');
      setJustEvaluated(false);
      return;
    }
    setExpression((curr) => {
      if (curr.length <= 1) return '0';
      return curr.slice(0, -1);
    });
  }, [justEvaluated]);

  const handleDigit = useCallback(
    (digit: string) => {
      setErrorMsg(null);
      lastEqualsExprRef.current = null;
      if (justEvaluated) {
        setExpression(digit);
        setPrevFormula('');
        setJustEvaluated(false);
        return;
      }
      setExpression((curr) => {
        if (curr.length >= 28) return curr;
        if (curr === '0') return digit;
        return curr + digit;
      });
    },
    [justEvaluated],
  );

  const handleDecimal = useCallback(() => {
    setErrorMsg(null);
    lastEqualsExprRef.current = null;
    if (justEvaluated) {
      setExpression('0.');
      setPrevFormula('');
      setJustEvaluated(false);
      return;
    }
    setExpression((curr) => {
      const segments = curr.split(/[+−×÷]/);
      const activeSegment = segments[segments.length - 1] ?? '';
      if (activeSegment.includes('.')) return curr;
      if (activeSegment === '' || activeSegment.endsWith('%')) return curr + '0.';
      return curr + '.';
    });
  }, [justEvaluated]);

  const handleOperator = useCallback(
    (op: string) => {
      setErrorMsg(null);
      lastEqualsExprRef.current = null;
      setJustEvaluated(false);
      setExpression((curr) => {
        if (curr === '0' && op === '−') return '−';
        const lastChar = curr[curr.length - 1];
        if (OPERATORS.has(lastChar)) {
          return curr.slice(0, -1) + op;
        }
        if (curr.length >= 28) return curr;
        return curr + op;
      });
    },
    [],
  );

  const handlePercent = useCallback(() => {
    setErrorMsg(null);
    lastEqualsExprRef.current = null;
    setJustEvaluated(false);
    setExpression((curr) => {
      const lastChar = curr[curr.length - 1];
      if (!lastChar || OPERATORS.has(lastChar) || lastChar === '%' || lastChar === '.') return curr;
      return curr + '%';
    });
  }, []);

  const handleToggleSign = useCallback(() => {
    setErrorMsg(null);
    lastEqualsExprRef.current = null;
    setJustEvaluated(false);
    setExpression((curr) => toggleLastNumberSign(curr));
  }, []);

  const handleEquals = useCallback(async () => {
    const rawExpr = expression;
    const now = Date.now();

    if (triggerMode === 'equals') {
      const unlocked = await onAttemptUnlock(rawExpr);
      if (unlocked) {
        setExpression('0');
        setPrevFormula('');
        setJustEvaluated(false);
        setErrorMsg(null);
        return;
      }
    } else if (triggerMode === 'double_equals') {
      const isSecondPress =
        justEvaluated &&
        lastEqualsExprRef.current !== null &&
        now - lastEqualsTimeRef.current < 2500;
      if (isSecondPress && lastEqualsExprRef.current) {
        const unlocked = await onAttemptUnlock(lastEqualsExprRef.current);
        if (unlocked) {
          setExpression('0');
          setPrevFormula('');
          setJustEvaluated(false);
          setErrorMsg(null);
          lastEqualsExprRef.current = null;
          return;
        }
      }
    }

    const result = evaluateBasicExpression(rawExpr);
    if (!result.ok) {
      setErrorMsg(result.error);
      setJustEvaluated(true);
      lastEqualsExprRef.current = rawExpr;
      lastEqualsTimeRef.current = now;
      return;
    }

    setPrevFormula(`${rawExpr} =`);
    setExpression(result.value);
    setErrorMsg(null);
    setJustEvaluated(true);
    lastEqualsExprRef.current = rawExpr;
    lastEqualsTimeRef.current = now;

    if (rawExpr !== result.value && /[+−×÷%]/.test(rawExpr)) {
      const entry: MathEntry = {
        id: `${now}`,
        expression: rawExpr,
        result: result.value,
        at: now,
      };
      persistHistory([entry, ...history].slice(0, 30));
    }
  }, [expression, history, justEvaluated, onAttemptUnlock, persistHistory, triggerMode]);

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
        if (historyOpen) {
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
    historyOpen,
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
            className="flex h-10 w-10 touch-manipulation items-center justify-center rounded-xl text-[#8E96A4] transition-colors hover:bg-white/[0.06] hover:text-[#F2F4F7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E07A2F]"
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

        {/* Keypad */}
        <div
          dir="ltr"
          className="grid grid-cols-4 gap-3 p-5 pb-7 select-none touch-manipulation sm:gap-3 sm:p-6"
        >
          <CalcKey
            onPress={handleClearAll}
            className="calc-key flex h-16 items-center justify-center rounded-2xl bg-[#252A32] text-lg font-medium text-[#E07A2F] hover:bg-[#2E343E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E07A2F]"
          >
            AC
          </CalcKey>
          <CalcKey
            onPress={handleBackspace}
            ariaLabel="حذف"
            className="calc-key flex h-16 items-center justify-center rounded-2xl bg-[#252A32] text-[#F2F4F7] hover:bg-[#2E343E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E07A2F]"
          >
            <Delete className="h-5 w-5" />
          </CalcKey>
          <CalcKey
            onPress={handlePercent}
            className="calc-key flex h-16 items-center justify-center rounded-2xl bg-[#252A32] font-mono text-xl font-medium text-[#F2F4F7] hover:bg-[#2E343E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E07A2F]"
          >
            %
          </CalcKey>
          <CalcKey
            onPress={() => handleOperator('÷')}
            className="calc-key flex h-16 items-center justify-center rounded-2xl bg-[#2B221D] font-mono text-2xl font-medium text-[#F3A161] hover:bg-[#3A2C24] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E07A2F]"
          >
            ÷
          </CalcKey>

          {['7', '8', '9'].map((digit) => (
            <CalcKey
              key={digit}
              onPress={() => handleDigit(digit)}
              className="calc-key flex h-16 items-center justify-center rounded-2xl bg-[#1E2228] font-mono text-2xl font-medium text-[#F2F4F7] hover:bg-[#262B33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E07A2F] tabular-nums"
            >
              {digit}
            </CalcKey>
          ))}
          <CalcKey
            onPress={() => handleOperator('×')}
            className="calc-key flex h-16 items-center justify-center rounded-2xl bg-[#2B221D] font-mono text-2xl font-medium text-[#F3A161] hover:bg-[#3A2C24] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E07A2F]"
          >
            ×
          </CalcKey>

          {['4', '5', '6'].map((digit) => (
            <CalcKey
              key={digit}
              onPress={() => handleDigit(digit)}
              className="calc-key flex h-16 items-center justify-center rounded-2xl bg-[#1E2228] font-mono text-2xl font-medium text-[#F2F4F7] hover:bg-[#262B33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E07A2F] tabular-nums"
            >
              {digit}
            </CalcKey>
          ))}
          <CalcKey
            onPress={() => handleOperator('−')}
            className="calc-key flex h-16 items-center justify-center rounded-2xl bg-[#2B221D] font-mono text-2xl font-medium text-[#F3A161] hover:bg-[#3A2C24] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E07A2F]"
          >
            −
          </CalcKey>

          {['1', '2', '3'].map((digit) => (
            <CalcKey
              key={digit}
              onPress={() => handleDigit(digit)}
              className="calc-key flex h-16 items-center justify-center rounded-2xl bg-[#1E2228] font-mono text-2xl font-medium text-[#F2F4F7] hover:bg-[#262B33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E07A2F] tabular-nums"
            >
              {digit}
            </CalcKey>
          ))}
          <CalcKey
            onPress={() => handleOperator('+')}
            className="calc-key flex h-16 items-center justify-center rounded-2xl bg-[#2B221D] font-mono text-2xl font-medium text-[#F3A161] hover:bg-[#3A2C24] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E07A2F]"
          >
            +
          </CalcKey>

          <CalcKey
            onPress={handleToggleSign}
            className="calc-key flex h-16 items-center justify-center rounded-2xl bg-[#1E2228] font-mono text-xl font-medium text-[#C5CCD6] hover:bg-[#262B33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E07A2F]"
          >
            ±
          </CalcKey>
          <CalcKey
            onPress={() => handleDigit('0')}
            className="calc-key flex h-16 items-center justify-center rounded-2xl bg-[#1E2228] font-mono text-2xl font-medium text-[#F2F4F7] hover:bg-[#262B33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E07A2F] tabular-nums"
          >
            0
          </CalcKey>
          <CalcKey
            onPress={handleDecimal}
            className="calc-key flex h-16 items-center justify-center rounded-2xl bg-[#1E2228] font-mono text-2xl font-medium text-[#F2F4F7] hover:bg-[#262B33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E07A2F]"
          >
            .
          </CalcKey>
          <CalcKey
            onPress={() => void handleEquals()}
            ariaLabel="يساوي"
            className="calc-key flex h-16 items-center justify-center rounded-2xl bg-[#E07A2F] font-mono text-2xl font-semibold text-[#0F1114] hover:bg-[#EE893F] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            =
          </CalcKey>
        </div>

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
                          setExpression(item.result);
                          setPrevFormula(`${item.expression} =`);
                          setJustEvaluated(true);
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
