// Conservative source checks. Swift's compiler remains the authority for types and overloads.
export function maskSwift(source) {
  // Keep UTF-16 offsets aligned with JavaScript strings.
  const out = source.split('');
  const errors = [];
  const blank = (start, end) => {
    for (let j = start; j < end; j++) if (out[j] !== '\n' && out[j] !== '\r') out[j] = ' ';
  };
  for (let i = 0; i < source.length;) {
    if (source.startsWith('//', i)) {
      const end = source.indexOf('\n', i);
      const next = end < 0 ? source.length : end;
      blank(i, next); i = next; continue;
    }
    if (source.startsWith('/*', i)) {
      const start = i; let depth = 1; i += 2;
      while (i < source.length && depth) {
        if (source.startsWith('/*', i)) { depth++; i += 2; }
        else if (source.startsWith('*/', i)) { depth--; i += 2; }
        else i++;
      }
      if (depth) errors.push({ offset: start, message: '閉じていないコメント' });
      blank(start, i); continue;
    }
    let hashes = 0;
    while (source[i + hashes] === '#') hashes++;
    if (source[i + hashes] === '"') {
      const start = i, quote = source.startsWith('"""', i + hashes) ? '"""' : '"';
      const endQuote = quote + '#'.repeat(hashes);
      const escape = '\\' + '#'.repeat(hashes);
      i += hashes + quote.length;
      let closed = false;
      while (i < source.length) {
        if (source.startsWith(escape, i)) { i += escape.length + 1; continue; }
        if (source.startsWith(endQuote, i)) { i += endQuote.length; closed = true; break; }
        if (quote === '"' && source[i] === '\n') break;
        i++;
      }
      if (!closed) errors.push({ offset: start, message: '閉じていない文字列' });
      blank(start, i); continue;
    }
    i++;
  }
  return { text: out.join(''), errors };
}

export function argumentLabels(text, open) {
  const stack = [')'], labels = [];
  let start = open + 1;
  const take = (end) => {
    const part = text.slice(start, end).trim();
    if (part) labels.push(/^([A-Za-z_]\w*)\s*:(?!:)/.exec(part)?.[1] ?? '_');
  };
  for (let i = start; i < text.length; i++) {
    const c = text[i], close = { '(': ')', '[': ']', '{': '}' }[c];
    if (close) stack.push(close);
    else if (c === stack.at(-1)) {
      stack.pop();
      if (!stack.length) { take(i); return labels; }
    } else if (c === ',' && stack.length === 1) { take(i); start = i + 1; }
  }
  return null;
}

export function checkSwift(source, contracts = []) {
  const { text, errors } = maskSwift(source);
  const stack = [], pairs = { '(': ')', '[': ']', '{': '}' };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (pairs[c]) stack.push({ close: pairs[c], offset: i });
    else if (')]}'.includes(c)) {
      if (stack.at(-1)?.close !== c) errors.push({ offset: i, message: '区切り記号が対応していません ' + c });
      else stack.pop();
    }
  }
  for (const item of stack) errors.push({ offset: item.offset, message: '閉じていない区切り記号 ' + item.close });
  for (const contract of contracts) {
    const escaped = contract.call.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp('\\b' + escaped + '\\s*\\(', 'g');
    for (const match of text.matchAll(pattern)) {
      const open = match.index + match[0].lastIndexOf('(');
      const labels = argumentLabels(text, open);
      if (labels && JSON.stringify(labels) !== JSON.stringify(contract.labels)) {
        errors.push({ offset: match.index, message: contract.call + ' の引数ラベルは ' + contract.labels.join(', ') + ' です' });
      }
    }
  }
  return errors;
}
