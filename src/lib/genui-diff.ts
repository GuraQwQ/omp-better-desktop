export interface DiffLine {
  type: 'equal' | 'add' | 'del';
  oldLine?: number;
  newLine?: number;
  text: string;
}

export function computeLineDiff(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.replace(/\r\n/g, '\n').split('\n');
  const b = after === '' ? [] : after.replace(/\r\n/g, '\n').split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const result: DiffLine[] = [];
  for (let i = 0; i < start; i++) result.push({ type: 'equal', oldLine: i + 1, newLine: i + 1, text: a[i] });

  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  // 超大文本直接按前后缀分块替换，避免 O(N*M) 内存与耗时。
  if (midA.length * midB.length > 250_000) {
    for (let i = 0; i < midA.length; i++) result.push({ type: 'del', oldLine: start + i + 1, text: midA[i] });
    for (let j = 0; j < midB.length; j++) result.push({ type: 'add', newLine: start + j + 1, text: midB[j] });
  } else {
    const m = midA.length, n = midB.length;
    const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i][j] = midA[i] === midB[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0, j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        result.push({ type: 'equal', oldLine: start + i + 1, newLine: start + j + 1, text: midA[i] });
        i++; j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        result.push({ type: 'del', oldLine: start + i + 1, text: midA[i] });
        i++;
      } else {
        result.push({ type: 'add', newLine: start + j + 1, text: midB[j] });
        j++;
      }
    }
    while (i < m) { result.push({ type: 'del', oldLine: start + i + 1, text: midA[i] }); i++; }
    while (j < n) { result.push({ type: 'add', newLine: start + j + 1, text: midB[j] }); j++; }
  }

  for (let i = endA, j = endB; i < a.length; i++, j++) {
    result.push({ type: 'equal', oldLine: i + 1, newLine: j + 1, text: a[i] });
  }
  return result;
}
