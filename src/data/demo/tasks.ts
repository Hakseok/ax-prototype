// Guided improvement tasks of the demo plant (D-82, DMO-100): three processes of seven steps
// (QC story, golden batch, energy review). Each step declares its question, how to read it, the
// decision rule, the common mistake, the decision keys it owns, recommended defaults (init), a
// validity rule that gates "next", the note it adds to the analysis log and a practice quiz.
// Changing an earlier decision clears the keys of later steps. All numbers come from analytics.ts.
import {
  ADOPT, DAYS, DEF_TYPES, FM, LOSS_PRICE, PKEYS, SHIFT_NAME, COMP, CFG, DEMAND_PRICE,
  factorRank, fmt, krw, md, productName, sgn, type Analytics, type Lot
} from './analytics';
import { mean, quantile, round, sdev, sum } from './stats';
import type { Task, TaskType } from './stores';

export type Data = Record<string, unknown>;
type Range = { lo: number; hi: number };
const arr = <T = string>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const str = (v: unknown) => (v == null ? '' : String(v));
const numOf = (l: Lot, k: string) => l[k as keyof Lot] as number;
export const pct0 = (v: number) => `${fmt(v * 100)}%`;
export const LIMITS = CFG.limits;

export interface Quiz {
  q: string;
  opts: string[];
  ans: number;
  why: string;
}
export interface Step {
  title: string;
  keys: string[];
  q: string;
  how: string;
  crit: string;
  pit: string;
  init?: (a: Analytics, t: Task, force: boolean) => void;
  valid: (a: Analytics, t: Task) => string;
  note: (a: Analytics, t: Task) => string;
  quiz?: (a: Analytics, t: Task) => Quiz | null;
}
export interface Process {
  key: TaskType;
  name: string;
  frame: string;
  steps: Step[];
}

// ---------- shared helpers ----------

export const kgRate = (L: Lot[], k: string) => {
  const kg = sum(L.map((l) => l.kg));
  return kg ? (sum(L.map((l) => (l.kg * numOf(l, k)) / 100)) / kg) * 100 : NaN;
};
export const lossOf = (k: string, L: Lot[]) => (sum(L.map((l) => (l.kg * numOf(l, k)) / 100)) * LOSS_PRICE);

/** Level shift in a lot feature (daily means): "when did a condition change". */
export function changePoint(a: Analytics, fid: string) {
  const dm = a.days.map((D) => {
    const L = a.lots.filter((l) => l.day === D.d);
    return L.length ? mean(L.map((l) => numOf(l, fid))) : null;
  });
  const idx = dm.map((v, i) => (v == null ? null : i)).filter((i): i is number => i != null);
  const vals = idx.map((i) => dm[i] as number);
  const s = sdev(vals);
  let best: { day: number; d: number; a: number; b: number } | null = null;
  for (let k = 5; k <= idx.length - 5; k++) {
    const x = mean(vals.slice(0, k));
    const y = mean(vals.slice(k));
    if (!best || Math.abs(y - x) > Math.abs(best.d)) best = { day: idx[k], d: y - x, a: x, b: y };
  }
  return best && Math.abs(best.d) / (s || 1) >= 1.5 ? best : null;
}
/** Before/after with product-mix adjustment (the before rate re-weighted to the after mix). */
export function beforeAfter(L: Lot[], k: string, day: number) {
  const B = L.filter((l) => l.day >= day - 14 && l.day < day);
  const A = L.filter((l) => l.day >= day);
  const kgA = sum(A.map((l) => l.kg));
  let n = 0;
  let d = 0;
  PKEYS.forEach((p) => {
    const r = kgRate(B.filter((l) => l.prod === p), k);
    const w = sum(A.filter((l) => l.prod === p).map((l) => l.kg)) / kgA;
    if (!Number.isNaN(r)) {
      n += w * r;
      d += w;
    }
  });
  return { B, A, rawB: kgRate(B, k), rawA: kgRate(A, k), adjB: d ? n / d : NaN };
}

// ---------- 1. quality improvement (QC story) ----------

export const qLots = (a: Analytics, t: Task) => a.lots.filter((l) => t.data.prod === 'all' || l.prod === t.data.prod);
export function qLossRows(a: Analytics) {
  return Object.keys(DEF_TYPES)
    .map((k) => ({ k, tot: lossOf(k, a.lots), a: lossOf(k, a.lots.filter((l) => l.day >= DAYS - 14)), b: lossOf(k, a.lots.filter((l) => l.day >= DAYS - 28 && l.day < DAYS - 14)) }))
    .sort((x, y) => y.a - x.a);
}
export const isProblem = (t: Task) => (l: Lot) => numOf(l, str(t.data.defType)) >= Number(t.data.thr);
export function verifyStats(a: Analytics, t: Task, id: string) {
  const d = t.data;
  const L = qLots(a, t);
  const P = L.filter(isProblem(t));
  const G = L.filter((l) => !isProblem(t)(l));
  const f = FM[id];
  if (f.cat) {
    const sh = (X: Lot[]) => X.filter((l) => l.shift === 'C').length / (X.length || 1);
    return { f, P, G, cat: true as const, sP: sh(P), sG: sh(G), dd: sh(P) - sh(G), oP: sh(P), oG: sh(G), ex: P[0], r: null, mP: NaN, mG: NaN };
  }
  const r = a.GOLD.all.RM[id];
  const out = (l: Lot) => (r ? numOf(l, id) < r.g10 || numOf(l, id) > r.g90 : false);
  const sd = sdev(L.map((l) => numOf(l, id))) || 1;
  const mP = mean(P.map((l) => numOf(l, id)));
  const mG = mean(G.map((l) => numOf(l, id)));
  const ex = r
    ? [...P].sort((x, y) => Math.abs(numOf(y, id) - r.gmed) - Math.abs(numOf(x, id) - r.gmed))[0]
    : [...P].sort((x, y) => numOf(y, str(d.defType)) - numOf(x, str(d.defType)))[0];
  return { f, P, G, cat: false as const, r: r ?? null, mP, mG, dd: (mP - mG) / sd, oP: P.filter(out).length / (P.length || 1), oG: G.filter(out).length / (G.length || 1), ex, sP: NaN, sG: NaN };
}
export const adopted = (t: Task) => arr(t.data.cands).filter((id) => (t.data.verdict as Record<string, string> | undefined)?.[id] === '채택');
export const ACTS: Record<string, string> = { alarm: '이탈 알림 등록', sop: '설정값·작업 표준 개정', check: '관련 설비 점검 항목 추가', qms: 'QMS 수입검사 기준 추가', dry: '기준 초과 원료 예비 건조', train: '작업 조 표준 재교육' };
export const actsFor = (id: string) => (FM[id].cat ? ['train'] : id === 'moisture' ? ['qms', 'dry'] : FM[id].ctrl ? ['alarm', 'sop', 'check'] : ['check']);
export const hasRange = (id: string) => !FM[id].cat && id !== 'micro';
export const rangeOf = (t: Task, id: string) => (t.data.range as Record<string, Range> | undefined)?.[id];
export function qEffect(a: Analytics, t: Task) {
  const d = t.data;
  const ids = adopted(t).filter(hasRange);
  const L = qLots(a, t);
  const inR = (l: Lot) => ids.every((id) => {
    const r = rangeOf(t, id);
    return !r || (numOf(l, id) >= r.lo && numOf(l, id) <= r.hi);
  });
  const IN = L.filter(inR);
  const OUT = L.filter((l) => !inR(l));
  const k = str(d.defType);
  const base = mean(IN.map((l) => numOf(l, k)));
  const exKg = sum(OUT.map((l) => (Math.max(0, numOf(l, k) - base) / 100) * l.kg));
  return { IN, OUT, base, out: mean(OUT.map((l) => numOf(l, k))), exKg, benefit: exKg * LOSS_PRICE * 0.7, share: IN.length / (L.length || 1) };
}
export function stdItems(t: Task) {
  const d = t.data;
  const out: string[] = [];
  adopted(t).forEach((id) => {
    const f = FM[id];
    const r = rangeOf(t, id);
    const rg = r ? `${fmt(r.lo, f.d)}~${fmt(r.hi, f.d)}${f.unit}` : '';
    arr(d.actions)
      .filter((x) => actsFor(id).includes(x))
      .forEach((x) =>
        out.push(({
          alarm: `알림 규칙 · ${f.tag} · ${rg} 벗어나 5분 지속 시 주의`, sop: `작업 표준 · ${f.label} 관리 범위 ${rg} 기재, 설정값 확인`, check: `설비 점검 · ${f.label} 관련 설비를 정기 점검 항목에 추가`,
          qms: `QMS 수입검사 · ${f.label} 상한 ${r ? fmt(r.hi, f.d) + f.unit : ''} 추가`, dry: 'MES 작업지시 · 수분 상한 초과 원료는 예비 건조 공정 경유', train: `교육 · ${f.label}별 작업 방법 표준 재교육`
        } as Record<string, string>)[x])
      );
  });
  out.push(`재발 감시 · 매주 ${DEF_TYPES[str(d.defType)]} ${fmt(Number(d.thr), 1)}% 이상 로트 비율 자동 점검`);
  return out;
}
export function qChange(a: Analytics, t: Task) {
  const d = t.data;
  for (const id of adopted(t).filter(hasRange)) {
    const cp = changePoint(a, id);
    if (cp) {
      const ba = beforeAfter(qLots(a, t), str(d.defType), cp.day);
      return { id, cp, ba, k: str(d.defType), red: 1 - ba.rawA / ba.adjB };
    }
  }
  return null;
}
export function exampleChange(a: Analytics) {
  const cp = changePoint(a, 'coolT') ?? { day: Math.round((ADOPT - a.days[0].t) / 86_400_000), a: NaN, b: NaN, d: 0 };
  const ba = beforeAfter(a.lots, 'pSurf', cp.day);
  return { id: 'coolT', cp, ba, k: 'pSurf', red: 1 - ba.rawA / ba.adjB };
}

const PQ: Process = {
  key: 'quality', name: '불량 줄이기', frame: 'QC 스토리 7단계',
  steps: [
    {
      title: '주제 정하기', keys: ['defType', 'prod'], q: '어떤 불량을 줄이면 효과가 가장 클까?',
      how: '불량 유형별 손실 금액(불량 중량 × 손실 단가)을 비교합니다. 30일 합계와 함께 최근 14일과 그 전 14일을 나란히 봅니다.',
      crit: '최근 손실이 크고 줄지 않는 유형을 고릅니다. 이미 줄고 있는 유형은 다른 개선이 진행 중일 수 있습니다.',
      pit: '불량률(%)만 비교하면 생산량이 적은 제품의 문제가 커 보입니다. 금액으로 비교합니다.',
      init(a, t, f) {
        if (f || !t.data.defType) t.data.defType = qLossRows(a)[0].k;
        if (f || !t.data.prod) t.data.prod = 'all';
      },
      valid: (_a, t) => (t.data.defType ? '' : '불량 유형을 고르세요'),
      note(a, t) {
        const r = qLossRows(a).find((x) => x.k === t.data.defType)!;
        return `대상: ${DEF_TYPES[str(t.data.defType)]} · ${productName(str(t.data.prod))}\n30일 손실 ${krw(r.tot)}, 최근 14일 ${krw(r.a)} (그 전 14일 ${krw(r.b)})`;
      },
      quiz(a) {
        const R = qLossRows(a);
        const ks = Object.keys(DEF_TYPES);
        const top = R[0].k;
        const top30 = [...R].sort((x, y) => y.tot - x.tot)[0].k;
        return {
          q: '최근 14일 손실이 가장 큰 불량 유형은?', opts: ks.map((k) => DEF_TYPES[k]), ans: ks.indexOf(top),
          why: `${DEF_TYPES[top]}입니다(${krw(R[0].a)}). ` + (top30 !== top ? `30일 합계로는 ${DEF_TYPES[top30]}이(가) 가장 크지만 최근에는 줄었습니다. 이미 줄고 있는 문제보다 지금 큰 문제를 먼저 봅니다.` : '30일 합계로도 가장 큽니다.')
        };
      }
    },
    {
      title: '현상 파악', keys: ['thr'], q: '문제가 언제, 어느 제품·조에서 생기나?',
      how: '일별 추이로 갑자기 늘었는지 꾸준한지 보고, 로트별 분포로 일부 로트에 몰려 있는지 봅니다.',
      crit: '"문제 로트" 기준(불량률 몇 % 이상)을 정해 10개 이상 모읍니다. 다음 단계에서 문제 로트와 정상 로트를 비교합니다.',
      pit: '평균만 보면 일부 로트에 몰린 문제를 놓칩니다. 기준을 너무 낮추면 정상 로트가 섞여 차이가 흐려집니다.',
      init(a, t, f) {
        if (f || t.data.thr == null) t.data.thr = round(quantile(qLots(a, t).map((l) => numOf(l, str(t.data.defType))), 0.75), 1);
      },
      valid(a, t) {
        const L = qLots(a, t);
        const n = L.filter(isProblem(t)).length;
        return !(Number(t.data.thr) > 0) ? '기준을 입력하세요' : n < 10 ? `문제 로트가 ${n}개입니다. 10개 이상이 되도록 기준을 낮추세요` : n > L.length * 0.6 ? '문제 로트가 전체의 60%를 넘습니다. 기준을 높이세요' : '';
      },
      note(a, t) {
        const L = qLots(a, t);
        const P = L.filter(isProblem(t));
        const sh = shiftShares(a, t).sort((x, y) => y[1] - x[1]);
        return `문제 로트: ${DEF_TYPES[str(t.data.defType)]} ${fmt(Number(t.data.thr), 1)}% 이상 ${P.length}개 / ${L.length}개 (${pct0(P.length / L.length)})\n문제 로트 비율이 가장 높은 조: ${SHIFT_NAME[sh[0][0]]} ${pct0(sh[0][1])}, 가장 낮은 조 ${pct0(sh[2][1])}`;
      },
      quiz(a, t) {
        const sh = shiftShares(a, t).map((x) => x[1]);
        const mx = sh.indexOf(Math.max(...sh));
        const ratio = Math.max(...sh) / (Math.min(...sh) || 1e-9);
        return {
          q: '문제 로트 비율이 가장 높은 작업 조는? (아래 표를 보세요)', opts: ['A', 'B', 'C'].map((s) => SHIFT_NAME[s]), ans: mx,
          why: `${SHIFT_NAME[['A', 'B', 'C'][mx]]} ${pct0(sh[mx])}입니다. ` + (ratio < 1.5 ? '다만 조 사이 차이가 1.5배 미만이라 작업 조보다는 공정 조건 쪽 원인일 가능성이 큽니다.' : '조 사이 차이가 커서 작업 방법 차이도 원인 후보에 넣습니다.')
        };
      }
    },
    {
      title: '원인 후보 찾기', keys: ['cands'], q: '이 불량과 관련이 큰 조건은 무엇인가?',
      how: '공정 조건(Historian), 원료(QMS), 작업 조(MES)마다 영향도(η²)를 계산했습니다. 요인을 5구간으로 나눴을 때 불량 차이를 얼마나 설명하는지입니다(0~1).',
      crit: '영향도 0.1 이상(보통 이상)인 요인을 2~3개 후보로 고릅니다.',
      pit: '관련이 크다고 원인이 확정된 것은 아닙니다. 다음 단계에서 확인합니다. 상관(r)만 보면 "너무 낮아도 너무 높아도 나쁜" U자 관계를 놓칩니다.',
      init(a, t, f) {
        if (f || !t.data.cands) {
          const rk = factorRank(qLots(a, t), str(t.data.defType));
          const c = rk.filter((x) => x.eta >= 0.1).slice(0, 3).map((x) => x.f.id);
          t.data.cands = c.length ? c : [rk[0].f.id];
        }
      },
      valid: (_a, t) => (!arr(t.data.cands).length ? '후보를 1개 이상 고르세요' : arr(t.data.cands).length > 4 ? '후보는 4개까지만 고르세요. 많으면 확인이 흐려집니다' : ''),
      note(a, t) {
        const rk = factorRank(qLots(a, t), str(t.data.defType));
        return '후보: ' + arr(t.data.cands).map((id) => {
          const x = rk.find((r) => r.f.id === id)!;
          return `${x.f.label}(η² ${fmt(x.eta, 2)}${x.ushape ? ', U자' : ''})`;
        }).join(', ');
      },
      quiz(a, t) {
        const rk = factorRank(qLots(a, t), str(t.data.defType)).slice(0, 4);
        const order = [1, 0, 3, 2].filter((i) => i < rk.length);
        return {
          q: '영향도가 가장 큰 요인은?', opts: order.map((i) => rk[i].f.label), ans: order.indexOf(0),
          why: `${rk[0].f.label}입니다(η² ${fmt(rk[0].eta, 2)}). ` + (rk[0].ushape ? `상관(r)은 ${fmt(rk[0].r, 2)}로 작아 보이지만 양쪽 끝 구간이 모두 나쁜 U자 관계라 영향도가 큽니다.` : '구간별 막대 차이가 가장 큽니다.')
        };
      }
    },
    {
      title: '원인 확인', keys: ['verdict', 'memo', 'field'], q: '후보가 정말 원인인가?',
      how: '문제 로트와 정상 로트의 조건을 나란히 놓고, 최적 범위(골든 로트 기준)를 벗어난 비율을 비교합니다. 대표 문제 로트는 로트 추적에서 시간 순서도 확인합니다.',
      crit: '문제 로트의 범위 이탈이 정상 로트의 2배 이상이고, 현장 담당자가 이유를 설명할 수 있으면 채택합니다.',
      pit: '데이터만으로 채택하지 않습니다. 같은 기간에 원료·설비·레시피 변경이 있었는지 현장에 꼭 확인합니다.',
      init(a, t, f) {
        const v = { ...((t.data.verdict as Record<string, string>) ?? {}) };
        arr(t.data.cands).forEach((id) => {
          if (f || !v[id]) {
            const s = verifyStats(a, t, id);
            v[id] = s.cat ? (Math.abs(s.dd) >= 0.15 ? '채택' : '기각') : (s.oP >= 2 * s.oG && s.oP >= 0.3) || Math.abs(s.dd) >= 0.8 ? '채택' : '기각';
          }
        });
        t.data.verdict = v;
        t.data.field ??= [];
        t.data.memo ??= {};
      },
      valid: (_a, t) => (!adopted(t).length ? '원인으로 채택한 후보가 없습니다. 하나 이상 채택하거나 이전 단계에서 후보를 바꾸세요' : !arr(t.data.field).includes('f1') ? '현장 담당자 확인을 체크하세요. 데이터만으로 원인을 확정하지 않습니다' : ''),
      note(a, t) {
        const v = t.data.verdict as Record<string, string>;
        const memo = (t.data.memo as Record<string, string>) ?? {};
        return arr(t.data.cands).map((id) => {
          const s = verifyStats(a, t, id);
          return `${s.f.label}: ${v[id]} — ${s.cat ? `문제 로트 야간 비율 ${pct0(s.sP)} vs 정상 ${pct0(s.sG)}` : `범위 밖 문제 ${pct0(s.oP)} vs 정상 ${pct0(s.oG)}, 차이 ${fmt(s.dd, 1)}σ`}${memo[id] ? ' · ' + memo[id] : ''}`;
        }).join('\n') + `\n현장 확인 ${arr(t.data.field).length}/3 항목`;
      },
      quiz(a, t) {
        const S = arr(t.data.cands).map((id) => verifyStats(a, t, id)).filter((s) => !s.cat);
        if (!S.length) return null;
        const mx = S.reduce((x, y) => (Math.abs(y.dd) > Math.abs(x.dd) ? y : x));
        return {
          q: '문제 로트와 정상 로트의 차이가 가장 큰 후보는?', opts: S.map((s) => s.f.label), ans: S.indexOf(mx),
          why: `${mx.f.label}입니다. 두 그룹 평균 차이가 표준편차의 ${fmt(Math.abs(mx.dd), 1)}배이고, 문제 로트의 ${pct0(mx.oP)}가 최적 범위 밖입니다(정상 로트 ${pct0(mx.oG)}). 그래도 현장 확인 전에는 원인으로 확정하지 않습니다.`
        };
      }
    },
    {
      title: '대책 수립', keys: ['range', 'actions', 'owner', 'due'], q: '어떤 값으로, 어떻게 관리할까?',
      how: '채택한 원인마다 관리 범위를 정합니다. 처음 값은 골든 로트의 범위(P10~P90)입니다. 범위를 바꾸면 과거 로트 중 범위 안 비율과 예상 효과가 다시 계산됩니다.',
      crit: '과거 로트의 30% 이상이 범위 안에 들어야 지킬 수 있는 범위입니다. 담당자와 완료 예정일을 정해야 다음으로 갑니다.',
      pit: '범위를 너무 좁히면 효과 추정은 커지지만 지키기 어려워 알림이 잦아지고 결국 무시됩니다.',
      init(a, t, f) {
        const range = { ...((t.data.range as Record<string, Range>) ?? {}) };
        adopted(t).filter(hasRange).forEach((id) => {
          if (f || !range[id]) {
            const r = a.GOLD.all.RM[id];
            const dg = FM[id].d;
            range[id] = { lo: id === 'moisture' ? 0 : round(r.g10, dg), hi: round(r.g90, dg) };
          }
        });
        t.data.range = range;
        if (f || !t.data.actions) t.data.actions = [...new Set(adopted(t).flatMap((id) => actsFor(id).slice(0, 2)))];
        if (t.data.owner == null) t.data.owner = '';
        if (f || !t.data.due) t.data.due = '10/16';
      },
      valid(_a, t) {
        for (const id of adopted(t).filter(hasRange)) {
          const r = rangeOf(t, id)!;
          if (!(r.lo < r.hi)) return `${FM[id].label}: 하한이 상한보다 작아야 합니다`;
        }
        return !arr(t.data.actions).length ? '조치를 하나 이상 고르세요' : !str(t.data.owner).trim() ? '담당자를 입력하세요' : '';
      },
      note(a, t) {
        const E = qEffect(a, t);
        return adopted(t).map((id) => (hasRange(id) ? `${FM[id].label} ${fmt(rangeOf(t, id)!.lo, FM[id].d)}~${fmt(rangeOf(t, id)!.hi, FM[id].d)}${FM[id].unit}` : FM[id].label)).join(', ') +
          `\n조치: ${arr(t.data.actions).map((x) => ACTS[x]).join(', ')} · 담당 ${str(t.data.owner)} · ${str(t.data.due)}까지\n예상 효과 월 ${krw(E.benefit)} (과거 로트 범위 안 ${pct0(E.share)}, 상한 추정, 시연용)`;
      },
      quiz(a, t) {
        const E = qEffect(a, t);
        return {
          q: '관리 범위를 지나치게 좁게 잡으면 생기는 문제는?', opts: ['불량이 늘어난다', '지키기 어려워 알림이 잦아지고 결국 무시된다', '효과 금액이 작게 계산된다', '아무 문제가 없다'], ans: 1,
          why: `지금 범위로는 과거 로트의 ${pct0(E.share)}가 범위 안입니다. 이 비율이 너무 낮으면 현장이 범위를 지키지 못해 알림이 일상이 됩니다.`
        };
      }
    },
    {
      title: '효과 확인', keys: ['effect'], q: '대책을 적용한 뒤 정말 줄었나?',
      how: '조건이 바뀐 날을 기준으로 전 14일과 후를 비교합니다. 제품 구성이 다르면 평균이 저절로 달라지므로, 전 기간 값을 후 기간 제품 구성으로 다시 계산(보정)해 비교합니다.',
      crit: '보정한 값 기준으로 20% 이상 줄고, 조건이 실제로 바뀐 것이 확인되면 "효과 있음"입니다. 적용 후 14일이 안 됐으면 "확인 예정"으로 둡니다.',
      pit: '적용 직후 며칠만 보고 판단하거나, 제품 구성 차이를 무시하고 단순 평균을 비교합니다.',
      init(a, t, f) {
        if (f || !t.data.effect) {
          const r = qChange(a, t);
          t.data.effect = r && r.red >= 0.2 ? '효과 있음' : '확인 예정';
        }
      },
      valid: (_a, t) => (t.data.effect ? '' : '효과 판정을 고르세요'),
      note(a, t) {
        const r = qChange(a, t);
        return r
          ? `${FM[r.id].label} ${md(a.days[r.cp.day].t)} 변경 감지 · ${DEF_TYPES[r.k]} ${fmt(r.ba.adjB, 2)}% → ${fmt(r.ba.rawA, 2)}% (제품 구성 보정, ${pct0(r.red)} 감소)\n판정: ${str(t.data.effect)}`
          : `조건 변경 아직 없음 · 확인 예정일 ${str(t.data.due)} + 14일\n판정: ${str(t.data.effect)}`;
      },
      quiz: () => ({
        q: '적용 전후를 비교할 때 제품 구성을 보정하는 이유는?', opts: ['데이터 양을 늘리려고', '제품마다 불량률이 달라 구성만 바뀌어도 평균이 변하기 때문', '계산을 단순하게 하려고', '보정할 필요는 없다'], ans: 1,
        why: '예를 들어 적용 후에 불량이 적은 제품을 많이 만들었다면, 대책 효과가 없어도 평균 불량률은 내려갑니다. 같은 제품 구성으로 맞춰야 대책의 효과만 남습니다.'
      })
    },
    {
      title: '표준화', keys: ['std'], q: '다시 생기지 않게 하려면 어디에 등록하나?',
      how: '앞 단계의 결정으로 등록할 항목을 자동으로 만들었습니다. 각 시스템(Historian, MES, QMS, 작업 표준)에 실제로 반영했는지 하나씩 확인합니다.',
      crit: '모든 항목을 반영해야 과제를 닫을 수 있습니다. 재발 감시는 과제가 끝난 뒤에도 매주 자동으로 돕니다.',
      pit: '대책을 사람의 기억에만 맡깁니다. 담당자가 바뀌면 같은 문제가 다시 생깁니다.',
      init(_a, t) {
        t.data.std ??= [];
      },
      valid: (_a, t) => (arr(t.data.std).length < stdItems(t).length ? '모든 항목의 반영을 확인하세요' : ''),
      note: (_a, t) => stdItems(t).join('\n')
    }
  ]
};
function shiftShares(a: Analytics, t: Task): [string, number][] {
  const L = qLots(a, t);
  return ['A', 'B', 'C'].map((s) => {
    const X = L.filter((l) => l.shift === s);
    return [s, X.filter(isProblem(t)).length / (X.length || 1)];
  });
}

// ---------- 2. golden batch ----------

export const GFEATS = ['crRet', 'coolT', 'speedDev', 'bbT', 'mixTime', 'mxF', 'wmF', 'moisture'];
export type Weights = { def: number; sec: number; spd: number };
export function gBase(a: Analytics, d: Data) {
  let L = a.lots.filter((l) => (d.prod === 'all' || l.prod === d.prod) && (d.period === 'all' || (d.period === 'after' ? l.t0 >= ADOPT : l.t0 < ADOPT)));
  if (arr(d.excl).includes('micro')) L = L.filter((l) => l.micro < 4);
  if (arr(d.excl).includes('change')) L = L.filter((l) => !l.afterChange);
  return L;
}
export function gSet(a: Analytics, d: Data, wo?: Weights) {
  const L = gBase(a, d);
  const w = wo ?? (d.w as Weights);
  const tw = w.def + w.sec + w.spd || 1;
  const rk = (vals: number[]) => {
    const s = [...vals].sort((x, y) => x - y);
    return (v: number) => (s.length > 1 ? s.indexOf(v) / (s.length - 1) : 0.5);
  };
  const rd = rk(L.map((l) => l.defect));
  const rs = rk(L.map((l) => l.sec / a.SECMED[l.prod]));
  const rp = rk(L.map((l) => l.speedDev));
  const S = L.map((l) => ({ l, s: (w.def * (1 - rd(l.defect)) + w.sec * (1 - rs(l.sec / a.SECMED[l.prod])) + w.spd * rp(l.speedDev)) / tw })).sort((x, y) => y.s - x.s);
  const top = S.slice(0, Math.max(5, Math.round(L.length * 0.2)));
  const rem = wo ? [] : arr<number>(d.removed);
  const G = top.filter((x) => !rem.includes(x.l.i)).map((x) => x.l);
  const R = L.filter((l) => !G.includes(l));
  return { L, S, top, G, R };
}
export function gFlags(l: Lot, L: Lot[]) {
  const out: string[] = [];
  if (l.dur < 160) out.push('짧은 로트(160분 미만)');
  ['crRet', 'coolT', 'speedDev', 'bbT'].forEach((id) => {
    const v = L.map((x) => numOf(x, id));
    if (numOf(l, id) < quantile(v, 0.01) || numOf(l, id) > quantile(v, 0.99)) out.push('극단값: ' + FM[id].label);
  });
  return out;
}
/** Golden lots against the rest: mean shift and spread difference (σ units); importance = the larger. */
export const gDiff = (a: Analytics, d: Data) => {
  const { L, G, R } = gSet(a, d);
  return GFEATS.map((id) => {
    const sd = sdev(L.map((l) => numOf(l, id))) || 1;
    const dm = (mean(G.map((l) => numOf(l, id))) - mean(R.map((l) => numOf(l, id)))) / sd;
    const sp = (sdev(R.map((l) => numOf(l, id))) - sdev(G.map((l) => numOf(l, id)))) / sd;
    return { id, f: FM[id], mg: mean(G.map((l) => numOf(l, id))), mr: mean(R.map((l) => numOf(l, id))), sg: sdev(G.map((l) => numOf(l, id))), sr: sdev(R.map((l) => numOf(l, id))), d: dm, sp, score: Math.max(Math.abs(dm), sp) };
  }).sort((x, y) => y.score - x.score);
};
export function gVerify(a: Analytics, d: Data) {
  const { L } = gSet(a, d);
  const inR = (l: Lot) => arr(d.feats).every((id) => {
    const r = (d.range as Record<string, Range> | undefined)?.[id];
    return !r || (numOf(l, id) >= r.lo && numOf(l, id) <= r.hi);
  });
  return { L, IN: L.filter(inR), OUT: L.filter((l) => !inR(l)), inR };
}
const periodName: Record<string, string> = { all: '전체 30일', before: '냉각롤 변경 전', after: '변경 후' };

const PG: Process = {
  key: 'golden', name: '최적 운전 조건 찾기', frame: '골든 배치 7단계',
  steps: [
    {
      title: '좋은 로트 정의', keys: ['w'], q: '이 라인에서 "좋은 로트"란 무엇인가?',
      how: '불량, 에너지 원단위, 속도 중 무엇을 얼마나 중시할지 비중을 정합니다. 로트마다 세 기준의 순위를 비중대로 더해 상위 20%를 골든 로트 후보로 고릅니다.',
      crit: '품질을 가장 크게(40% 이상) 두되 에너지와 속도를 함께 넣습니다. 아래 비교표로 비중에 따라 골든 로트가 어떻게 달라지는지 확인합니다.',
      pit: '불량만 보면 속도를 크게 늦춘 로트가 골든 로트가 됩니다. 원단위는 제품마다 달라서 제품 중앙값 대비로 비교합니다.',
      init(_a, t, f) {
        if (f || !t.data.w) t.data.w = { def: 50, sec: 30, spd: 20 };
        t.data.prod ??= 'all';
        t.data.period ??= 'all';
        t.data.excl ??= ['micro', 'change'];
      },
      valid(_a, t) {
        const w = t.data.w as Weights;
        const tw = w.def + w.sec + w.spd;
        return tw > 0 ? (w.def / tw < 0.3 ? '품질 비중이 30% 미만입니다. 품질을 더 중시하세요' : '') : '비중을 정하세요';
      },
      note(_a, t) {
        const w = t.data.w as Weights;
        const tw = w.def + w.sec + w.spd;
        return `좋은 로트 = 불량 ${pct0(w.def / tw)} · 원단위 ${pct0(w.sec / tw)} · 속도 ${pct0(w.spd / tw)} 가중 순위 상위 20%`;
      },
      quiz: () => ({
        q: '불량만 100%로 두고 골든 로트를 고르면 어떤 로트가 뽑히기 쉬운가?', opts: ['속도를 높인 로트', '속도를 늦춘 로트', '전력을 많이 쓴 로트', '차이가 없다'], ans: 1,
        why: '속도를 늦추면 두께 불량과 짧은 정지가 줄어 불량은 낮지만 생산성이 떨어집니다. 그래서 속도와 원단위를 함께 넣습니다.'
      })
    },
    {
      title: '대상 정하기', keys: ['prod', 'period', 'excl'], q: '어떤 로트를 비교 대상으로 삼을까?',
      how: '제품, 기간, 제외할 로트를 정합니다. 시스템이 조건이 크게 바뀐 날을 찾아 알려 줍니다.',
      crit: '대상 로트가 30개 이상이어야 범위를 믿을 수 있습니다. 운전 조건이 크게 바뀐 날이 있으면 그 전후를 섞을지 판단합니다.',
      pit: '규격 교체 직후 로트나 짧은 정지가 잦은 로트처럼 정상 운전이 아닌 로트가 섞이면 범위가 흐려집니다.',
      init(_a, t, f) {
        if (f) {
          t.data.prod = 'all';
          t.data.period = 'all';
          t.data.excl = ['micro', 'change'];
        }
      },
      valid: (a, t) => (gBase(a, t.data).length < 30 ? `대상 로트가 ${gBase(a, t.data).length}개입니다. 30개 이상이 되도록 범위를 넓히세요` : ''),
      note: (a, t) => `대상: ${productName(str(t.data.prod))} · ${periodName[str(t.data.period)]} · 제외 ${arr(t.data.excl).map((x) => ({ micro: '짧은 정지 잦은 로트', change: '규격 교체 직후' } as Record<string, string>)[x]).join(', ') || '없음'} → ${gBase(a, t.data).length}로트`
    },
    {
      title: '골든 로트 검토', keys: ['removed'], q: '자동으로 고른 골든 로트에 이상한 로트는 없나?',
      how: '점수 순으로 상위 20%를 보여 줍니다. 짧은 로트나 극단값이 있는 로트에는 표시가 붙습니다.',
      crit: '표시가 붙은 로트는 이유를 보고 뺍니다. 남은 골든 로트가 8개 이상이어야 합니다.',
      pit: '점수만 믿고 그대로 씁니다. 우연히 좋았던 짧은 로트나 측정 이상 로트가 기준을 왜곡합니다.',
      init(a, t, f) {
        if (f || !t.data.removed) {
          const { top, L } = gSet(a, { ...t.data, removed: [] });
          t.data.removed = top.filter((x) => gFlags(x.l, L).length).map((x) => x.l.i);
        }
      },
      valid: (a, t) => (gSet(a, t.data).G.length < 8 ? '골든 로트가 8개 미만입니다. 제외를 줄이거나 이전 단계에서 대상을 넓히세요' : ''),
      note(a, t) {
        const { top, G } = gSet(a, t.data);
        return `골든 로트 ${G.length}개 (자동 선정 ${top.length}개 중 ${top.length - G.length}개 제외)`;
      }
    },
    {
      title: '조건 차이 찾기', keys: ['feats'], q: '골든 로트는 다른 로트와 무엇이 다른가?',
      how: '두 가지 차이를 봅니다. 평균 차이는 골든 로트가 더 높게·낮게 운전됐는지, 흩어짐 차이는 골든 로트가 좁은 범위에 모여 있는지입니다. 둘 다 표준편차 배수이고, 큰 쪽을 중요도로 씁니다.',
      crit: '중요도 0.3 이상인 신호를 2~3개 고릅니다. 운전으로 조정할 수 없는 조건(원료 수분)은 원료 관리 대상으로 따로 표시됩니다.',
      pit: '평균만 비교합니다. "너무 낮아도 너무 높아도 나쁜" 신호는 평균이 같아 보여도 골든 로트가 가운데에 모여 있습니다. 또 관리 항목이 많으면 현장이 지키지 못합니다.',
      init(a, t, f) {
        if (f || !t.data.feats) {
          const D = gDiff(a, t.data);
          const c = D.filter((x) => x.score >= 0.3).slice(0, 3).map((x) => x.id);
          t.data.feats = c.length ? c : [D[0].id];
        }
      },
      valid: (_a, t) => (!arr(t.data.feats).length ? '관리할 신호를 하나 이상 고르세요' : arr(t.data.feats).length > 4 ? '관리 신호는 4개까지만 고르세요. 많으면 현장이 지키지 못하고 검증도 어려워집니다' : ''),
      note(a, t) {
        const D = gDiff(a, t.data);
        return '관리 신호: ' + arr(t.data.feats).map((id) => {
          const x = D.find((y) => y.id === id)!;
          return `${x.f.label}(평균 ${sgn(x.d, 1)}σ, 흩어짐 ${sgn(x.sp, 1)}σ)`;
        }).join(', ');
      },
      quiz(a, t) {
        const D = gDiff(a, t.data);
        const u = D.find((x) => x.sp > Math.abs(x.d)) ?? D[0];
        const opts = D.slice(0, 4).map((x) => x.f.label);
        const ans = Math.max(0, opts.indexOf(u.f.label));
        return {
          q: '평균은 비슷하지만 골든 로트가 좁은 범위에 모여 있는(흩어짐 차이가 큰) 신호는?', opts, ans,
          why: `${u.f.label}입니다(흩어짐 ${sgn(u.sp, 1)}σ, 평균 ${sgn(u.d, 1)}σ). 이런 신호는 상한과 하한을 함께 관리해야 합니다.`
        };
      }
    },
    {
      title: '권장 범위 정하기', keys: ['range'], q: '각 신호를 어느 범위로 운전할까?',
      how: '처음 값은 골든 로트의 P5~P95입니다. 막대에서 회색은 전체 로트, 진한 막대는 골든 로트(P10~P90), 테두리는 지금 정한 범위입니다.',
      crit: '설비 운전 한계 안이어야 합니다. 범위를 바꾸면 다음 단계에서 과거 로트로 검증합니다.',
      pit: '통계 범위를 그대로 설비 설정에 넣습니다. 설비 설계 한계와 안전 조건은 공정 기술 담당자가 확인합니다.',
      init(a, t, f) {
        const { G } = gSet(a, t.data);
        const range = { ...((t.data.range as Record<string, Range>) ?? {}) };
        arr(t.data.feats).forEach((id) => {
          if (f || !range[id]) {
            const v = G.map((l) => numOf(l, id));
            const dg = FM[id].d;
            range[id] = { lo: round(quantile(v, 0.05), dg), hi: round(quantile(v, 0.95), dg) };
          }
        });
        t.data.range = range;
      },
      valid(_a, t) {
        for (const id of arr(t.data.feats)) {
          const r = rangeOf(t, id)!;
          const lm = LIMITS[id];
          if (!(r.lo < r.hi)) return `${FM[id].label}: 하한이 상한보다 작아야 합니다`;
          if (lm && (r.lo < lm[0] || r.hi > lm[1])) return `${FM[id].label}: 설비 운전 한계(${lm[0]}~${lm[1]}) 안으로 정하세요`;
        }
        return '';
      },
      note: (_a, t) => arr(t.data.feats).map((id) => `${FM[id].label} ${fmt(rangeOf(t, id)!.lo, FM[id].d)}~${fmt(rangeOf(t, id)!.hi, FM[id].d)}${FM[id].unit}`).join('\n')
    },
    {
      title: '과거 데이터로 검증', keys: ['confirm'], q: '이 범위를 지킨 로트는 실제로 좋았나?',
      how: '모든 권장 범위를 지킨 과거 로트와 하나라도 벗어난 로트의 성과를 비교합니다.',
      crit: '범위 안 로트가 10개 이상이고, 불량·원단위가 범위 밖보다 좋아야 합니다. 범위 안 비율이 15% 미만이면 범위가 너무 좁습니다.',
      pit: '범위 안 로트가 몇 개뿐인데 좋은 결과를 믿습니다. 표본이 적으면 우연일 수 있습니다.',
      init(_a, t) {
        t.data.confirm ??= [];
      },
      valid(a, t) {
        const { IN } = gVerify(a, t.data);
        return IN.length < 5 ? '범위 안 로트가 5개 미만입니다. 범위를 넓히세요' : !arr(t.data.confirm).includes('ok') ? '검증 결과를 확인하고 범위 확정을 체크하세요' : '';
      },
      note(a, t) {
        const { L, IN, OUT } = gVerify(a, t.data);
        const rel = (X: Lot[]) => mean(X.map((l) => l.sec / a.SECMED[l.prod])) * 100;
        return `범위 안 로트 ${IN.length}개(${pct0(IN.length / L.length)}): 불량 ${fmt(mean(IN.map((l) => l.defect)), 2)}% vs 밖 ${fmt(mean(OUT.map((l) => l.defect)), 2)}%, 원단위 ${fmt(rel(IN))}% vs ${fmt(rel(OUT))}% (제품 중앙값=100%)`;
      }
    },
    {
      title: '운영 반영', keys: ['recalc', 'owner', 'live'], q: '이 범위를 현장에서 어떻게 지키게 할까?',
      how: '확정한 범위로 이탈 감시 규칙을 만들고, 지금 운전 값이 범위 안인지 바로 확인합니다. 데이터가 쌓이면 범위를 다시 계산할 주기도 정합니다.',
      crit: '담당자와 재계산 주기를 정하고, 감시 규칙 등록을 확인해야 과제를 닫을 수 있습니다.',
      pit: '범위를 한 번 정하고 그대로 둡니다. 원료·설비가 바뀌면 최적 조건도 바뀝니다.',
      init(_a, t, f) {
        if (f || !t.data.recalc) t.data.recalc = '월 1회';
        t.data.owner ??= '';
        t.data.live ??= [];
      },
      valid: (_a, t) => (!str(t.data.owner).trim() ? '담당자를 입력하세요' : !arr(t.data.live).includes('ok') ? '감시 규칙 등록을 확인하세요' : ''),
      note: (_a, t) => `감시 규칙 ${arr(t.data.feats).length}개 등록 · 재계산 ${str(t.data.recalc)} · 담당 ${str(t.data.owner)}`
    }
  ]
};

// ---------- 3. energy saving (energy review) ----------

export const MEAS: Record<string, { name: string; base: (a: Analytics) => number; rate: number; unit: string }> = {
  idle: { name: '정지 시 롤 가열 대기 모드(설정의 60%)', base: (a) => a.energy.idleCost, rate: 40, unit: '절감률 %' },
  peak: { name: '재가동 순차 기동 (롤 승온 → 15분 뒤 반바리)', base: (a) => (a.energy.maxAll - a.energy.maxNo) * DEMAND_PRICE, rate: 100, unit: '피크 저감 달성률 %' },
  tou: { name: '규격 교체를 경부하·중간부하 시간대로 이동', base: (a) => a.energy.touSave, rate: 70, unit: '이동 가능 비율 %' },
  excess: { name: '원료 대기 정지 줄이기 (투입 계획 사전 확인)', base: (a) => a.energy.waitCost, rate: 50, unit: '정지 감소율 %' }
};
export const wasteOf = (a: Analytics, k: string) => a.energy.wastes.find((w) => w.key === k)!;
export const compTotals = (a: Analytics) => {
  const tot = sum(COMP.map(([k]) => sum(a.days.map((D) => D.comp[k]))));
  return COMP.map(([k, n]) => ({ k, n, kwh: sum(a.days.map((D) => D.comp[k])), share: sum(a.days.map((D) => D.comp[k])) / tot }));
};
export const stateKwh = (a: Analytics) => {
  let run = 0;
  let stop = 0;
  let plan = 0;
  for (let k = 0; k < Math.min(a.NMIN, DAYS * 1440); k++) {
    const v = a.PW[k] / 60;
    if (a.ST[k] > 0) run += v;
    else if (a.ST[k] === 0) stop += v;
    else plan += v;
  }
  return { run, stop, plan };
};
export const measureSaving = (a: Analytics, t: Task, k: string) => (MEAS[k].base(a) * Number((t.data.rate as Record<string, number>)?.[k] ?? MEAS[k].rate)) / 100;
export function eStd(a: Analytics, t: Task) {
  const d = t.data;
  const m = arr(d.measures);
  const out = [`EMS 목표 · 원단위 ${fmt(a.ALL.sec * (1 - Number(d.target) / 100))} kWh/t (${d.target}% 개선)`];
  if (m.includes('idle')) out.push('MES → EMS 알림 · 비계획 정지 30분 이상 예상 시 롤 가열 대기 모드 안내');
  if (m.includes('peak')) out.push(`EMS 알림 · 15분 수요 ${fmt(a.energy.maxNo)} kW 초과 예상 시 · 재가동 순서 안내`);
  if (m.includes('tou')) out.push('생산 계획 · 최대부하 시간대(11시, 13~18시) 규격 교체 표시');
  if (m.includes('excess')) out.push('MES 작업지시 · 투입 원료 사전 확인 항목 추가');
  out.push(`월간 에너지 검토 · 기준선 대비 누적 절감량(CUSUM)과 원단위 · 담당 ${str(d.owner)}`);
  return out;
}

const PE: Process = {
  key: 'energy', name: '에너지 비용 줄이기', frame: '에너지 검토 7단계 (ISO 50001 방식)',
  steps: [
    {
      title: '사용 현황', keys: ['seu'], q: '전력을 어디에, 어떤 상태에서 가장 많이 쓰나?',
      how: '계통별 전력량과, 라인이 운전 중일 때·멈춰 있을 때 쓴 전력을 나눠 봅니다.',
      crit: '전체의 15% 이상을 쓰는 계통을 주요 에너지 사용처(SEU)로 정합니다.',
      pit: '총량이 큰 곳만 보면 멈춰 있을 때 새는 전력을 놓칩니다. 상태별 사용량도 함께 봅니다.',
      init(a, t, f) {
        if (f || !t.data.seu) t.data.seu = compTotals(a).filter((c) => c.share >= 0.15).map((c) => c.k);
      },
      valid: (_a, t) => (arr(t.data.seu).length ? '' : '주요 사용처를 하나 이상 고르세요'),
      note: (_a, t) => `주요 에너지 사용처: ${arr(t.data.seu).map((k) => COMP.find((c) => c[0] === k)![1]).join(', ')}`,
      quiz(a) {
        const s = stateKwh(a);
        return {
          q: '라인이 비계획 정지 중일 때 쓴 전력은 30일 전력량의 몇 %쯤인가?', opts: ['1% 미만', `${fmt((s.stop / a.ALL.kwh) * 100, 1)}%`, '30% 이상', '0%'], ans: 1,
          why: `멈춰 있어도 롤 가열이 켜져 있어 ${fmt((s.stop / a.ALL.kwh) * 100, 1)}%를 씁니다. 생산에 기여하지 않는 전력입니다.`
        };
      }
    },
    {
      title: '기준선 만들기', keys: ['target'], q: '생산량에 맞는 적정 전력 사용량은 얼마인가?',
      how: '일별 생산량과 전력량으로 직선 기준선(전력량 = 고정 부하 + 톤당 전력 × 생산량)을 만듭니다. 기준선보다 위에 있는 날이 낭비가 있었던 날입니다.',
      crit: '설명력(R²)이 0.6 이상이면 기준선으로 씁니다. 원단위 목표는 3~10% 사이에서 정합니다.',
      pit: '원단위(kWh/t)만 보면 생산량이 적은 날은 고정 부하 때문에 나빠 보입니다. 기준선으로 생산량 영향을 뺍니다.',
      init(_a, t, f) {
        if (f || !t.data.target) t.data.target = 5;
      },
      valid: (a) => (a.energy.r2 < 0.6 ? '기준선 설명력이 부족합니다' : ''),
      note: (a, t) => `기준선: 전력량 = ${fmt(a.energy.co[0] / 1000, 2)} MWh + ${fmt(a.energy.co[1])} kWh/t × 생산량 (R² ${fmt(a.energy.r2, 2)})\n원단위 목표 ${t.data.target}% 개선 → ${fmt(a.ALL.sec * (1 - Number(t.data.target) / 100))} kWh/t`
    },
    {
      title: '낭비 찾기', keys: ['wastes'], q: '어떤 유형의 낭비가 얼마나 있나?',
      how: '흔한 낭비 네 가지를 같은 30일 데이터로 금액화했습니다. 각 카드는 서로 다른 시스템을 맞대어 찾은 결과입니다.',
      crit: '금액이 큰 2개 정도를 먼저 다룹니다. 한 번에 다 하면 효과 검증이 어려워집니다.',
      pit: '전력량이 큰 설비만 바꾸려 합니다. 운전 방법(대기 모드, 기동 순서, 작업 시간대)으로 줄이는 낭비가 투자 없이 빠릅니다.',
      init(a, t, f) {
        if (f || !t.data.wastes) t.data.wastes = [...a.energy.wastes].sort((x, y) => y.amount - x.amount).slice(0, 2).map((w) => w.key);
      },
      valid: (_a, t) => (arr(t.data.wastes).length ? '' : '다룰 낭비를 하나 이상 고르세요'),
      note: (a, t) => arr(t.data.wastes).map((k) => `${wasteOf(a, k).name} ${krw(wasteOf(a, k).amount)}/30일 — ${wasteOf(a, k).desc}`).join('\n'),
      quiz(a) {
        const ws = [...a.energy.wastes].sort((x, y) => y.amount - x.amount);
        return { q: '30일 금액이 가장 큰 낭비는?', opts: a.energy.wastes.map((w) => w.name), ans: a.energy.wastes.indexOf(ws[0]), why: `${ws[0].name}입니다(${krw(ws[0].amount)}). ${ws[0].desc}.` };
      }
    },
    {
      title: '원인 확인', keys: ['conf'], q: '낭비가 왜, 언제 생기나?',
      how: '낭비가 생긴 시점을 MES 정지 사유, Historian 운전 상태와 맞대어 봅니다.',
      crit: '원인을 설명할 수 있는 낭비만 대책으로 넘깁니다. 각 낭비의 확인란을 체크합니다.',
      pit: '설비 고장처럼 피하기 어려운 정지까지 모두 줄일 수 있다고 봅니다. 사유별로 나눠 봅니다.',
      init(_a, t) {
        t.data.conf ??= [];
      },
      valid: (_a, t) => (arr(t.data.wastes).every((k) => arr(t.data.conf).includes(k)) ? '' : '다룰 낭비마다 원인 확인을 체크하세요'),
      note: (a, t) =>
        arr(t.data.wastes).map((k) => `${wasteOf(a, k).name}: 원인 확인`).join('\n') +
        (arr(t.data.wastes).includes('idle') ? `\n정지 중 롤 가열 주요 사유: ${Object.entries(a.energy.byR).sort((x, y) => y[1].cost - x[1].cost).slice(0, 2).map((x) => x[0]).join(', ')}` : '')
    },
    {
      title: '대책 세우기', keys: ['measures', 'rate', 'owner'], q: '무엇을 바꾸면 얼마나 줄어드나?',
      how: '낭비마다 운전 방법을 바꾸는 대책을 제시합니다. 절감률은 가정이며 직접 바꿀 수 있습니다.',
      crit: '투자 없이 운전 방법으로 할 수 있는 대책부터 고릅니다. 담당자를 정해야 다음으로 갑니다.',
      pit: '가정한 절감률을 실제 효과로 착각합니다. 다음 단계의 검증으로 확인합니다.',
      init(_a, t, f) {
        if (f || !t.data.measures) t.data.measures = [...arr(t.data.wastes)];
        const rate = { ...((t.data.rate as Record<string, number>) ?? {}) };
        Object.keys(MEAS).forEach((k) => {
          if (f || rate[k] == null) rate[k] = MEAS[k].rate;
        });
        t.data.rate = rate;
        t.data.owner ??= '';
      },
      valid: (_a, t) => (!arr(t.data.measures).length ? '대책을 하나 이상 고르세요' : !str(t.data.owner).trim() ? '담당자를 입력하세요' : ''),
      note: (a, t) => arr(t.data.measures).map((k) => `${MEAS[k].name}: 월 ${krw(measureSaving(a, t, k))} (${MEAS[k].unit} ${(t.data.rate as Record<string, number>)[k]})`).join('\n') + `\n담당 ${str(t.data.owner)}`
    },
    {
      title: '절감량 검증 방법', keys: ['mvPeriod', 'mvCrit'], q: '대책 효과를 어떻게 확인할까?',
      how: '기준선이 예측한 전력량과 실제 전력량의 차이를 날마다 누적(CUSUM)합니다. 선이 내려가면 기준선보다 덜 쓰고 있다는 뜻입니다.',
      crit: '대책 적용일 이후 누적선의 기울기가 아래로 꺾이면 절감이 시작된 것입니다. 검증 기간과 판정 기준을 미리 정해 둡니다.',
      pit: '대책 후 전력량이 줄었다고 바로 효과로 봅니다. 생산량이 줄어도 전력량은 줄어듭니다. 기준선으로 생산량 영향을 뺀 값을 봅니다.',
      init(_a, t, f) {
        if (f || !t.data.mvPeriod) t.data.mvPeriod = '4주';
        if (f || !t.data.mvCrit) t.data.mvCrit = '예상 절감의 50% 이상';
      },
      valid: (_a, t) => (t.data.mvPeriod && t.data.mvCrit ? '' : '검증 기간과 기준을 고르세요'),
      note: (_a, t) => `검증: 기준선 대비 누적 차이(CUSUM) · ${str(t.data.mvPeriod)} · 판정 기준 ${str(t.data.mvCrit)}`
    },
    {
      title: '관리 체계', keys: ['std'], q: '줄인 상태를 어떻게 유지할까?',
      how: '앞 단계 결정으로 목표, 알림 규칙, 정기 검토 항목을 만들었습니다. 각 시스템에 반영했는지 확인합니다.',
      crit: '모든 항목을 반영해야 과제를 닫을 수 있습니다.',
      pit: '한 번 줄이고 끝냅니다. 원단위는 월마다 기준선과 비교해야 다시 늘어나는 것을 잡습니다.',
      init(_a, t) {
        t.data.std ??= [];
      },
      valid: (a, t) => (arr(t.data.std).length < eStd(a, t).length ? '모든 항목의 반영을 확인하세요' : ''),
      note: (a, t) => eStd(a, t).join('\n')
    }
  ]
};

export const PROCS: Record<TaskType, Process> = { quality: PQ, golden: PG, energy: PE };

// ---------- task engine ----------

const clone = (t: Task): Task => JSON.parse(JSON.stringify(t)) as Task;

/** Recommended starting points from a recommendation card (DMO-090 → DMO-100). */
export const REC_TASK: Record<string, { type: TaskType; step: number; data: Data }> = {
  R1: { type: 'quality', step: 3, data: { defType: 'pThk', prod: 'all', cands: ['crRet'] } },
  R2: { type: 'quality', step: 3, data: { defType: 'pBub', prod: 'all', cands: ['moisture'] } },
  R3: { type: 'quality', step: 3, data: { defType: 'pSurf', prod: 'all', cands: ['coolT'] } },
  R4: { type: 'energy', step: 3, data: { wastes: ['idle'] } },
  R5: { type: 'energy', step: 3, data: { wastes: ['peak'] } }
};

export function newTask(a: Analytics, tasks: Task[], type: TaskType, opt: { step?: number; data?: Data; practice?: boolean; title?: string; from?: string; by: string; at: string }): Task {
  const n = tasks.reduce((x, t) => Math.max(x, Number(t.id.slice(1)) || 0), 0) + 1;
  const P = PROCS[type];
  const start = opt.step ?? 0;
  const t: Task = { id: `T${n}`, type, step: start, done: [], data: { ...(opt.data ?? {}) }, quiz: {}, practice: !!opt.practice, title: opt.title ?? P.name, created: opt.at, updated: opt.at, by: opt.by, from: opt.from };
  for (let i = 0; i <= start; i++) {
    P.steps[i].init?.(a, t, false);
    if (i < start) t.done.push(i);
  }
  return t;
}

/** Apply recommended defaults of the current step (and only missing keys) before showing it. */
export function prepared(a: Analytics, t: Task): Task {
  const c = clone(t);
  PROCS[c.type].steps[c.step].init?.(a, c, false);
  return c;
}
export function clearAfter(t: Task, i: number) {
  const P = PROCS[t.type];
  P.steps.slice(i + 1).forEach((s, j) => {
    s.keys.forEach((k) => delete t.data[k]);
    delete t.quiz[i + 1 + j];
  });
  t.done = t.done.filter((x) => x <= i);
}
/** Set one decision of the current step; later steps' decisions are cleared. */
export function setDecision(t: Task, key: string, value: unknown): Task {
  const c = clone(t);
  const path = key.split('.');
  let o = c.data as Record<string, unknown>;
  path.slice(0, -1).forEach((k) => {
    o[k] = { ...((o[k] as Record<string, unknown>) ?? {}) };
    o = o[k] as Record<string, unknown>;
  });
  o[path[path.length - 1]] = value;
  clearAfter(c, c.step);
  return c;
}
export function stepState(a: Analytics, t: Task) {
  const S = PROCS[t.type].steps[t.step];
  const err = S.valid(a, t);
  const qz = t.practice && S.quiz ? S.quiz(a, t) : null;
  return { S, err, qz, needQuiz: !!qz && t.quiz[t.step] == null };
}
export function recommend(a: Analytics, t: Task): Task {
  const c = clone(t);
  PROCS[c.type].steps[c.step].init?.(a, c, true);
  clearAfter(c, c.step);
  return c;
}
export function goNext(a: Analytics, t: Task): Task {
  const s = stepState(a, t);
  if (s.err || s.needQuiz) return t;
  const c = clone(t);
  if (!c.done.includes(c.step)) c.done.push(c.step);
  if (c.step === PROCS[c.type].steps.length - 1) c.finished = true;
  else {
    c.step++;
    PROCS[c.type].steps[c.step].init?.(a, c, false);
  }
  return c;
}

/** Analysis log (notes of completed steps) — the body of the improvement report. */
export function reportSections(a: Analytics, t: Task) {
  const P = PROCS[t.type];
  return P.steps.map((s, i) => ({ title: `${i + 1}. ${s.title}`, done: t.done.includes(i), text: t.done.includes(i) ? s.note(a, t) : '진행 전' }));
}

/** Goal cards of the task home. */
export function goals(a: Analytics) {
  const wasteSum = sum(a.energy.wastes.map((w) => w.amount));
  return [
    { type: 'quality' as const, name: '불량 줄이기', steps: 'QC 스토리 7단계: 주제 → 현상 → 원인 후보 → 원인 확인 → 대책 → 효과 → 표준화', value: `30일 불량 손실 ${krw(a.ALL.loss)}`, hint: '처음이라면 연습 과제부터' },
    { type: 'golden' as const, name: '최적 운전 조건 찾기', steps: '골든 배치 7단계: 좋은 로트 정의 → 대상 → 골든 로트 검토 → 조건 차이 → 권장 범위 → 검증 → 운영 반영', value: `최적 범위 밖 로트 ${a.GOLD.all.OUT.length}개 / ${a.lots.length}개`, hint: '숙련자 노하우를 기준으로 남깁니다' },
    { type: 'energy' as const, name: '에너지 비용 줄이기', steps: '에너지 검토 7단계: 사용 현황 → 기준선 → 낭비 찾기 → 원인 확인 → 대책 → 검증 방법 → 관리', value: `낭비 추정 30일 ${krw(wasteSum)}`, hint: '투자 없이 운전 방법부터' }
  ];
}
