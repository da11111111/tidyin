function compare(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const difference = (x[i] ?? 0) - (y[i] ?? 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

export function satisfies(version, requirement) {
  const match = /^(=|>=|<=|>|<|~>)?\s*(\d+(?:\.\d+)*)$/.exec(requirement.trim());
  if (!match || !/^\d+(?:\.\d+)*$/.test(version)) return false;
  const [, op = '=', target] = match;
  const c = compare(version, target);
  if (op === '~>') {
    const parts = target.split('.').map(Number);
    const index = Math.max(0, parts.length - 2);
    const upper = parts.slice(0, index + 1);
    upper[index]++;
    return c >= 0 && compare(version, upper.join('.')) < 0;
  }
  return ({ '=': c === 0, '>=': c >= 0, '<=': c <= 0, '>': c > 0, '<': c < 0 })[op];
}
