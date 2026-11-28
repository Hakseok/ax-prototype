// Small statistics helpers of the demo analytics (D-82). Pure functions, no state.
export const sum = (a: number[]): number => a.reduce((x, y) => x + y, 0);
export const mean = (a: number[]): number => (a.length ? sum(a) / a.length : NaN);
/** Population standard deviation. */
export const sdev = (a: number[]): number => {
  const m = mean(a);
  return Math.sqrt(mean(a.map((x) => (x - m) ** 2)));
};
/** Linear-interpolated quantile, q in 0..1. */
export const quantile = (a: number[], q: number): number => {
  const s = [...a].sort((x, y) => x - y);
  if (!s.length) return NaN;
  const p = (s.length - 1) * q;
  const i = Math.floor(p);
  return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (p - i);
};
export const pearson = (x: number[], y: number[]): number => {
  const mx = mean(x);
  const my = mean(y);
  let a = 0;
  let b = 0;
  let c = 0;
  for (let i = 0; i < x.length; i++) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    a += dx * dy;
    b += dx * dx;
    c += dy * dy;
  }
  return b && c ? a / Math.sqrt(b * c) : 0;
};
/** Ordinary least squares with intercept: returns [b0, b1, ...]. */
export const ols = (X: number[][], y: number[]): number[] => {
  const k = X[0].length + 1;
  const A = Array.from({ length: k }, () => new Array<number>(k + 1).fill(0));
  X.forEach((row, i) => {
    const r = [1, ...row];
    for (let a = 0; a < k; a++) {
      for (let b = 0; b < k; b++) A[a][b] += r[a] * r[b];
      A[a][k] += r[a] * y[i];
    }
  });
  for (let c = 0; c < k; c++) {
    let p = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let j = c; j <= k; j++) A[r][j] -= f * A[c][j];
    }
  }
  return A.map((row, i) => row[k] / row[i]);
};
export const round = (v: number, digits: number): number => Math.round(v * 10 ** digits) / 10 ** digits;
