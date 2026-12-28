/**
 * Safe recursive-descent arithmetic evaluator for basic calculator expressions.
 * Supports +, -, *, /, %, unary minus, and decimals without eval().
 */
export function evaluateBasicExpression(rawExpr: string): { ok: true; value: string } | { ok: false; error: string } {
  const cleaned = rawExpr
    .trim()
    .replaceAll('÷', '/')
    .replaceAll('×', '*')
    .replaceAll('−', '-')
    .replace(/\s+/g, '');

  if (!cleaned) {
    return { ok: true, value: '0' };
  }

  // Strip trailing binary operator if user presses = right after an operator
  const sanitized = cleaned.replace(/[+\-*/]+$/, '');
  if (!sanitized) {
    return { ok: true, value: '0' };
  }

  if (!/^[0-9+\-*/.%]+$/.test(sanitized)) {
    return { ok: false, error: 'خطأ' };
  }

  // Tokenize numbers (with optional trailing %) and operators
  const tokens: Array<{ type: 'num'; value: number } | { type: 'op'; value: string }> = [];
  let i = 0;

  while (i < sanitized.length) {
    const ch = sanitized[i];
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      const prev = tokens[tokens.length - 1];
      if (ch === '-' && (!prev || prev.type === 'op')) {
        // Unary minus before number
        let numStr = '-';
        i += 1;
        while (i < sanitized.length && /[0-9.]/.test(sanitized[i])) {
          numStr += sanitized[i];
          i += 1;
        }
        if (numStr === '-' || numStr === '-.') {
          return { ok: false, error: 'خطأ' };
        }
        let parsed = Number(numStr);
        if (i < sanitized.length && sanitized[i] === '%') {
          parsed /= 100;
          i += 1;
        }
        if (!Number.isFinite(parsed)) {
          return { ok: false, error: 'خطأ' };
        }
        tokens.push({ type: 'num', value: parsed });
        continue;
      }
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }

    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      let dotCount = 0;
      while (i < sanitized.length && /[0-9.]/.test(sanitized[i])) {
        if (sanitized[i] === '.') dotCount += 1;
        if (dotCount > 1) return { ok: false, error: 'خطأ' };
        numStr += sanitized[i];
        i += 1;
      }
      let parsed = Number(numStr);
      if (!Number.isFinite(parsed)) {
        return { ok: false, error: 'خطأ' };
      }
      if (i < sanitized.length && sanitized[i] === '%') {
        parsed /= 100;
        i += 1;
      }
      tokens.push({ type: 'num', value: parsed });
      continue;
    }

    return { ok: false, error: 'خطأ' };
  }

  if (tokens.length === 0) {
    return { ok: true, value: '0' };
  }

  // First pass: resolve * and /
  const additive: Array<{ type: 'num'; value: number } | { type: 'op'; value: string }> = [];
  let idx = 0;
  while (idx < tokens.length) {
    const token = tokens[idx];
    if (token.type === 'op' && (token.value === '*' || token.value === '/')) {
      const left = additive.pop();
      const right = tokens[idx + 1];
      if (!left || left.type !== 'num' || !right || right.type !== 'num') {
        return { ok: false, error: 'خطأ' };
      }
      if (token.value === '/' && right.value === 0) {
        return { ok: false, error: 'لا يمكن القسمة على 0' };
      }
      const combined = token.value === '*' ? left.value * right.value : left.value / right.value;
      if (!Number.isFinite(combined)) {
        return { ok: false, error: 'خطأ' };
      }
      additive.push({ type: 'num', value: combined });
      idx += 2;
    } else {
      additive.push(token);
      idx += 1;
    }
  }

  // Second pass: resolve + and -
  if (additive[0]?.type !== 'num') {
    return { ok: false, error: 'خطأ' };
  }
  let acc = additive[0].value;
  for (let j = 1; j < additive.length; j += 2) {
    const op = additive[j];
    const rhs = additive[j + 1];
    if (!op || op.type !== 'op' || !rhs || rhs.type !== 'num') {
      return { ok: false, error: 'خطأ' };
    }
    acc = op.value === '+' ? acc + rhs.value : acc - rhs.value;
  }

  if (!Number.isFinite(acc)) {
    return { ok: false, error: 'خطأ' };
  }

  return { ok: true, value: formatCalcNumber(acc) };
}

export function formatCalcNumber(value: number): string {
  if (Object.is(value, -0) || Math.abs(value) === 0) return '0';
  const abs = Math.abs(value);
  if (abs >= 1e12 || (abs > 0 && abs < 1e-8)) {
    return value.toExponential(6).replace(/\.?0+e/, 'e');
  }
  // Eliminate classic floating point noise like 0.30000000000000004
  const rounded = Number(value.toPrecision(12));
  return String(rounded);
}

export function toggleLastNumberSign(expr: string): string {
  if (!expr || expr === '0') return expr;
  const match = expr.match(/^(.*?)(\(?-?[0-9.]+%?)$/);
  if (!match) return expr;
  const prefix = match[1];
  const last = match[2];
  if (last.startsWith('-')) {
    return prefix + last.slice(1);
  }
  return prefix + '-' + last;
}
