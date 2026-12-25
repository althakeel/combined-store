function money(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function roundMoney(value) {
  return Math.round(money(value) * 100) / 100;
}

export function normalizePriceRule(rule = {}) {
  const mode = ['keep', 'increase', 'decrease'].includes(rule.mode) ? rule.mode : 'keep';
  const unit = rule.unit === 'percent' ? 'percent' : 'amount';
  const value = Number(rule.value);
  return {
    mode,
    unit,
    value: Number.isFinite(value) ? value : 0,
  };
}

export function applySalePrice(current, rule) {
  const nextRule = normalizePriceRule(rule);
  const base = money(current);
  if (nextRule.mode === 'keep') return roundMoney(base);
  if (nextRule.value < 0) throw new Error('Enter a price change of 0 or more');
  const delta = nextRule.unit === 'percent' ? base * (nextRule.value / 100) : nextRule.value;
  const next = nextRule.mode === 'increase' ? base + delta : base - delta;
  return Math.max(0, roundMoney(next));
}

export function priceRuleLabel(rule) {
  const nextRule = normalizePriceRule(rule);
  if (nextRule.mode === 'keep') return 'Keep the current sale price';
  const change = nextRule.unit === 'percent' ? `${nextRule.value}%` : `AED ${nextRule.value.toFixed(2)}`;
  return nextRule.mode === 'increase'
    ? `Increase sale price by ${change}`
    : `Decrease sale price by ${change}`;
}
