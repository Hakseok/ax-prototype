// Step bodies of the guided improvement tasks (DMO-100). Every number comes from
// src/data/demo/tasks.ts and analytics.ts; this file only lays out views and decision inputs.
import type { ReactNode } from 'react';
import { Checkbox, Input, InputNumber, Radio, Slider } from 'antd';
import { Link } from 'react-router-dom';
import { Chart, ScatterChart } from '../../components/Chart';
import { KpiCard } from '../../components/KpiCard';
import { StatusBadge } from '../../components/StatusBadge';
import { terms } from '../../config';
import { DAYS, DEF_TYPES, FM, PKEYS, SHIFT_NAME, factorRank, fmt, krw, liveCheck, md, mdhm, productName, sgn, strength, type Analytics, type Lot } from '../../data/demo/analytics';
import { mean, quantile, sum } from '../../data/demo/stats';
import type { Task } from '../../data/demo/stores';
import {
  ACTS, LIMITS, MEAS, actsFor, adopted, changePoint, compTotals, eStd, exampleChange, gBase, gDiff, gFlags, gSet, gVerify, hasRange, isProblem,
  kgRate, lossOf, measureSaving, pct0, qChange, qEffect, qLossRows, qLots, rangeOf, stateKwh, stdItems, verifyStats, wasteOf, type Weights
} from '../../data/demo/tasks';
import { useShellLink } from '../../shell/links';
import { Callout, Hint, RangeBar, SourceTag } from './common';

export interface StepProps {
  a: Analytics;
  t: Task;
  set: (key: string, value: unknown) => void;
}
type Body = (p: StepProps) => ReactNode;

const arr = <T = string>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const Decision = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="dm-decision">
    <h4>내 결정 · {title}</h4>
    {children}
  </div>
);
const Checks = ({ k, t, set, items }: { k: string; t: Task; set: StepProps['set']; items: { value: string | number; label: ReactNode }[] }) => (
  <Checkbox.Group className="dm-stack" value={arr(t.data[k])} onChange={(v) => set(k, v)} options={items.map((i) => ({ value: i.value, label: i.label }))} />
);
const Choice = ({ k, t, set, items }: { k: string; t: Task; set: StepProps['set']; items: { value: string | number; label: ReactNode }[] }) => (
  <Radio.Group value={t.data[k]} onChange={(e) => set(k, e.target.value)} options={items.map((i) => ({ value: i.value, label: i.label }))} />
);
const LotLink = ({ l }: { l: Lot }) => {
  const link = useShellLink();
  return <Link to={link('DMO-040', { lot: l.id })}>{l.id}</Link>;
};
const RangeInputs = ({ t, set, id }: { t: Task; set: StepProps['set']; id: string }) => {
  const f = FM[id];
  const r = rangeOf(t, id)!;
  const step = f.d ? 10 ** -f.d : 1;
  return (
    <span className="dm-inline">
      <InputNumber size="small" step={step} value={r.lo} onChange={(v) => set(`range.${id}`, { ...r, lo: Number(v) })} aria-label={`${f.label} 하한`} />~
      <InputNumber size="small" step={step} value={r.hi} onChange={(v) => set(`range.${id}`, { ...r, hi: Number(v) })} aria-label={`${f.label} 상한`} />
      {f.unit}
    </span>
  );
};
const cats = (a: Analytics) => a.days.map((d) => md(d.t));

// ---------- quality ----------

const Q: Body[] = [
  ({ a, t, set }) => {
    const R = qLossRows(a);
    const last = (p: string) => a.lots.filter((l) => (p === 'all' || l.prod === p) && l.day >= DAYS - 14);
    return (
      <>
        <div className="dm-chart dm-chart--s">
          <Chart ariaLabel="불량 유형별 손실" categories={R.map((r) => DEF_TYPES[r.k])} unit="손실 천 원" series={[
            { name: '그 전 14일', data: R.map((r) => r.b / 1000), kind: 'bar', color: 'compare' },
            { name: '최근 14일', data: R.map((r) => r.a / 1000), kind: 'bar', color: 'color-series-1' }
          ]} />
        </div>
        <Hint>회색은 그 전 14일, 파란색은 최근 14일 손실입니다(시연용 단가). 파란 막대가 회색보다 길면 악화되는 중입니다.</Hint>
        <table className="dm-table">
          <thead><tr><th>불량 유형</th><th className="n">30일 손실</th><th className="n">최근 14일</th><th className="n">그 전 14일</th><th>변화</th></tr></thead>
          <tbody>{R.map((r) => <tr key={r.k}><td>{DEF_TYPES[r.k]}</td><td className="n">{krw(r.tot)}</td><td className="n">{krw(r.a)}</td><td className="n">{krw(r.b)}</td><td>{r.a > r.b * 1.1 ? '늘어남' : r.a < r.b * 0.9 ? '줄어듦' : '비슷함'}</td></tr>)}</tbody>
        </table>
        <Decision title="대상 불량과 제품">
          <div className="caption">불량 유형 (최근 14일 손실)</div>
          <Choice k="defType" t={t} set={set} items={R.map((r) => ({ value: r.k, label: `${DEF_TYPES[r.k]} ${krw(r.a)}` }))} />
          <div className="caption">제품 (최근 14일 {DEF_TYPES[String(t.data.defType)]} 손실)</div>
          <Choice k="prod" t={t} set={set} items={['all', ...PKEYS].map((p) => ({ value: p, label: `${productName(p)} ${krw(lossOf(String(t.data.defType), last(p)))}` }))} />
        </Decision>
      </>
    );
  },
  ({ a, t, set }) => {
    const k = String(t.data.defType);
    const L = qLots(a, t);
    const P = L.filter(isProblem(t));
    const dv = a.days.map((D) => {
      const X = L.filter((l) => l.day === D.d);
      return X.length ? kgRate(X, k) : null;
    });
    const vs = L.map((l) => l[k as 'pThk'] as number);
    const top = quantile(vs, 0.98);
    const w = top / 20;
    const cnt = new Array(21).fill(0);
    vs.forEach((v) => cnt[Math.min(20, Math.floor(v / w))]++);
    const thr = Number(t.data.thr);
    const grp = (keys: string[], by: 'shift' | 'prod', name: (x: string) => string) =>
      keys.map((x) => {
        const X = L.filter((l) => l[by] === x);
        const n = X.filter(isProblem(t)).length;
        return X.length ? <tr key={by + x}><td>{name(x)}</td><td className="n">{X.length}</td><td className="n">{n}</td><td className="n">{pct0(n / X.length)}</td><td className="n">{fmt(kgRate(X, k), 2)}%</td></tr> : null;
      });
    return (
      <>
        <div className="dm-row">
          <div>
            <div className="caption">일별 {DEF_TYPES[k]}(%)</div>
            <div className="dm-chart dm-chart--s"><Chart ariaLabel="일별 불량" categories={cats(a)} unit="%" fractionDigits={2} symbols series={[{ name: DEF_TYPES[k], data: dv, color: 'color-series-1' }]} /></div>
          </div>
          <div>
            <div className="caption">로트별 분포 (분홍: 문제 로트 기준 이상)</div>
            <div className="dm-chart dm-chart--s"><Chart ariaLabel="로트 분포" categories={cnt.map((_, i) => fmt(i * w, 1))} unit="로트 수" series={[
              { name: '정상', data: cnt.map((c, i) => (i * w >= thr - 1e-9 ? null : c)), kind: 'bar', stack: 'h', color: 'compare' },
              { name: '문제 로트', data: cnt.map((c, i) => (i * w >= thr - 1e-9 ? c : null)), kind: 'bar', stack: 'h', color: 'color-series-4' }
            ]} /></div>
          </div>
        </div>
        <Hint>점이 갑자기 뛴 날이 있으면 그날의 사건(원료 입고, 설비 정비)을 먼저 의심합니다. 오른쪽 꼬리에 로트가 몰려 있으면 일부 로트의 문제입니다.</Hint>
        <table className="dm-table">
          <thead><tr><th>구분</th><th className="n">로트</th><th className="n">문제 로트</th><th className="n">문제 로트 비율</th><th className="n">{DEF_TYPES[k]}</th></tr></thead>
          <tbody>{grp(['A', 'B', 'C'], 'shift', (x) => SHIFT_NAME[x])}{t.data.prod === 'all' && grp(PKEYS, 'prod', productName)}</tbody>
        </table>
        <Decision title="문제 로트 기준">
          <span className="dm-inline">{DEF_TYPES[k]} <InputNumber size="small" step={0.1} value={thr} onChange={(v) => set('thr', Number(v))} aria-label="문제 로트 기준" /> % 이상 → 문제 로트 <strong>{P.length}개</strong> / {L.length}개 ({pct0(P.length / L.length)}) <span className="caption">추천: 상위 25% 지점</span></span>
        </Decision>
      </>
    );
  },
  ({ a, t, set }) => {
    const rk = factorRank(qLots(a, t), String(t.data.defType));
    const mx = Math.max(...rk.map((x) => x.eta), 0.01);
    const c0 = rk.find((x) => x.f.id === arr(t.data.cands)[0]);
    return (
      <>
        <table className="dm-table">
          <thead><tr><th>후보</th><th>요인</th><th>원천</th><th>영향도(η²)</th><th className="n">상관(r)</th><th>{DEF_TYPES[String(t.data.defType)]}이 가장 높은 구간</th></tr></thead>
          <tbody>
            {rk.map((x) => (
              <tr key={x.f.id}>
                <td><Checkbox checked={arr(t.data.cands).includes(x.f.id)} onChange={(e) => set('cands', e.target.checked ? [...arr(t.data.cands), x.f.id] : arr(t.data.cands).filter((c) => c !== x.f.id))} aria-label={x.f.label} /></td>
                <td>{x.f.label}{x.ushape && <div className="caption">양쪽 끝이 나쁨(U자)</div>}</td>
                <td><SourceTag s={x.f.src} /></td>
                <td><div className="dm-inline"><div className="dm-bar" style={{ flex: '1 1 0' }}><span style={{ width: `${(x.eta / mx) * 100}%` }} /></div><span className="num">{fmt(x.eta, 2)}</span> <span className="caption">{strength(x.eta)}</span></div></td>
                <td className="n">{x.r == null ? '—' : fmt(x.r, 2)}</td>
                <td>{x.worst.label} {x.f.unit} · {fmt(x.worst.mean, 2)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
        {c0 && (
          <>
            <div className="caption">첫 번째 후보({c0.f.label})의 구간별 {DEF_TYPES[String(t.data.defType)]}(%)</div>
            <div className="dm-chart dm-chart--s"><Chart ariaLabel="구간별 불량" categories={c0.B.map((b) => `${b.label} (${b.n})`)} unit="%" fractionDigits={2} series={[{ name: '구간 평균', data: c0.B.map((b) => b.mean), kind: 'bar', color: 'color-series-1' }]} /></div>
          </>
        )}
        <Hint>막대 높이가 구간마다 크게 다르면 그 요인이 불량과 관련이 큽니다. 양 끝 막대가 높으면 적정 범위가 있다는 뜻입니다.</Hint>
        <Decision title="원인 후보">
          <span>표에서 체크한 요인 {arr(t.data.cands).length}개: <strong>{arr(t.data.cands).map((id) => FM[id].label).join(', ') || '없음'}</strong> <span className="caption">추천: 영향도 0.1 이상 최대 3개</span></span>
        </Decision>
      </>
    );
  },
  ({ a, t, set }) => {
    const v = (t.data.verdict as Record<string, string>) ?? {};
    const memo = (t.data.memo as Record<string, string>) ?? {};
    const k = String(t.data.defType);
    return (
      <>
        <Hint>문제 로트의 점이 띠(최적 범위) 밖에 몰려 있고 정상 로트는 띠 안에 있으면 원인일 가능성이 큽니다. 두 무리가 비슷하게 퍼져 있으면 관련이 약합니다.</Hint>
        <div className="dm-cands">
          {arr(t.data.cands).map((id) => {
            const s = verifyStats(a, t, id);
            return (
              <div className="dm-cand" key={id}>
                <div className="dm-inline"><strong>{s.f.label}</strong><SourceTag s={s.f.src} /><span className="toolbar__spacer" />
                  <Radio.Group value={v[id]} onChange={(e) => set(`verdict.${id}`, e.target.value)} options={['채택', '보류', '기각']} />
                </div>
                {s.cat ? (
                  <div className="dm-ev"><div><dt className="caption">문제 로트 중 야간 조</dt><dd>{pct0(s.sP)}</dd></div><div><dt className="caption">정상 로트 중 야간 조</dt><dd>{pct0(s.sG)}</dd></div><div><dt className="caption">차이</dt><dd>{sgn((s.sP - s.sG) * 100, 0)}%p</dd></div></div>
                ) : (
                  <>
                    <dl className="dm-ev">
                      <div><dt className="caption">문제 로트 평균</dt><dd>{fmt(s.mP, s.f.d)} {s.f.unit}</dd></div>
                      <div><dt className="caption">정상 로트 평균</dt><dd>{fmt(s.mG, s.f.d)} {s.f.unit}</dd></div>
                      <div><dt className="caption">차이(표준편차 배수)</dt><dd>{fmt(s.dd, 2)}</dd></div>
                      <div><dt className="caption">최적 범위 밖: 문제 / 정상</dt><dd>{s.r ? `${pct0(s.oP)} / ${pct0(s.oG)}` : '범위 없음'}</dd></div>
                    </dl>
                    <div className="dm-chart dm-chart--s">
                      <ScatterChart ariaLabel={`${s.f.label} 문제 정상 비교`} xName={`${s.f.label} (${s.f.unit})`} yName={`${DEF_TYPES[k]} (%)`} xDigits={s.f.d === 2 ? 2 : 1} yDigits={1}
                        band={s.r ? { from: s.r.g10, to: s.r.g90, label: '최적 범위' } : undefined}
                        groups={[
                          { name: '문제 로트', color: 'color-series-4', points: s.P.map((l) => ({ x: l[id as 'crRet'] as number, y: l[k as 'pThk'] as number, id: l.id })) },
                          { name: '정상 로트', color: 'compare', hollow: true, points: s.G.map((l) => ({ x: l[id as 'crRet'] as number, y: l[k as 'pThk'] as number, id: l.id })) }
                        ]} />
                    </div>
                  </>
                )}
                <div className="dm-inline caption">
                  {s.ex && <>대표 문제 로트 <LotLink l={s.ex} /> 조건 변화가 불량보다 먼저 나타났는지 로트 추적에서 확인하세요.</>}
                  <span className="toolbar__spacer" />
                  메모 <Input size="small" style={{ width: '24em' }} value={memo[id] ?? ''} onChange={(e) => set(`memo.${id}`, e.target.value)} placeholder="근거·현장 의견" aria-label={`${s.f.label} 메모`} />
                </div>
              </div>
            );
          })}
        </div>
        <Decision title="현장 확인">
          <Checks k="field" t={t} set={set} items={[
            { value: 'f1', label: '공정 기술 담당자가 이 해석에 동의함 (필수)' },
            { value: 'f2', label: '같은 기간 원료·설비·레시피 변경이 없었음을 확인함' },
            { value: 'f3', label: '대표 로트에서 조건 변화가 불량보다 먼저 나타남을 확인함' }
          ]} />
        </Decision>
      </>
    );
  },
  ({ a, t, set }) => {
    const E = qEffect(a, t);
    const ids = adopted(t);
    return (
      <>
        <table className="dm-table">
          <thead><tr><th>채택한 원인</th><th>관리 범위</th><th className="n">골든 로트 범위</th><th className="n">설비 운전 한계(가정)</th><th>확인</th></tr></thead>
          <tbody>
            {ids.map((id) => {
              const f = FM[id];
              if (!hasRange(id)) return <tr key={id}><td>{f.label}</td><td colSpan={4} className="caption">범위로 관리하지 않음 · 작업 방법·점검으로 대응</td></tr>;
              const r = rangeOf(t, id)!;
              const g = a.GOLD.all.RM[id];
              const lm = LIMITS[id];
              const bad = !(r.lo < r.hi) ? '하한이 상한보다 작아야 합니다' : lm && (r.lo < lm[0] || r.hi > lm[1]) ? '설비 운전 한계 밖' : '';
              return (
                <tr key={id}>
                  <td>{f.label}<div className="tag">{f.tag}</div></td>
                  <td><RangeInputs t={t} set={set} id={id} /></td>
                  <td className="n">{fmt(g.g10, f.d)} ~ {fmt(g.g90, f.d)}</td>
                  <td className="n">{lm ? `${lm[0]} ~ ${lm[1]}` : '—'}</td>
                  <td>{bad ? <StatusBadge level="warning" label={bad} /> : <StatusBadge level="normal" label="가능" />}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="dm-kpis dm-kpis--4">
          <KpiCard label="과거 로트 중 범위 안" value={E.share * 100} unit="%" footnote={`${E.IN.length}개 / ${E.IN.length + E.OUT.length}개`} />
          <KpiCard label={`범위 안 ${DEF_TYPES[String(t.data.defType)]}`} value={E.base} unit="%" fractionDigits={2} footnote={`범위 밖 ${fmt(E.out, 2)}%`} />
          <KpiCard label="줄일 수 있는 불량(30일)" value={E.exKg / 1000} unit="t" fractionDigits={1} footnote="범위 밖 로트가 범위 안 수준이 되면" />
          <KpiCard label={`예상 효과(월, ${terms.badges.demoOnly})`} value={E.benefit / 1000} unit="천 원" footnote="× 회수 가능 70%(가정)" />
        </div>
        <Hint>범위 안 비율이 30%보다 낮으면 범위가 너무 좁습니다. 예상 효과는 범위를 완벽히 지킨다는 가정의 상한입니다.</Hint>
        <Decision title="조치와 담당">
          <Checks k="actions" t={t} set={set} items={[...new Set(ids.flatMap(actsFor))].map((x) => ({ value: x, label: ACTS[x] }))} />
          <span className="dm-inline">담당자 <Input size="small" style={{ width: '16em' }} value={String(t.data.owner ?? '')} onChange={(e) => set('owner', e.target.value)} placeholder="이름 또는 부서" aria-label="담당자" /> 완료 예정일 <Input size="small" style={{ width: '8em' }} value={String(t.data.due ?? '')} onChange={(e) => set('due', e.target.value)} aria-label="완료 예정일" /></span>
        </Decision>
      </>
    );
  },
  ({ a, t, set }) => {
    const r = qChange(a, t);
    const x = r ?? exampleChange(a);
    return (
      <>
        {!r && <Callout>채택한 조건({adopted(t).map((id) => FM[id].label).join(', ')})은 아직 바뀐 흔적이 없습니다. 대책을 적용하면 바뀐 날을 자동으로 찾아 전후를 비교합니다. 확인 예정일: <strong>{String(t.data.due)} + 14일</strong>. 아래는 방법 예시(냉각롤 조건 변경)입니다.</Callout>}
        <dl className="dm-ev">
          <div><dt className="caption">바뀐 조건</dt><dd>{FM[x.id].label} {fmt(x.cp.a, 1)} → {fmt(x.cp.b, 1)}{FM[x.id].unit}</dd></div>
          <div><dt className="caption">바뀐 날(자동 감지)</dt><dd>{md(a.days[x.cp.day].t)}</dd></div>
          <div><dt className="caption">{DEF_TYPES[x.k]} 전 → 후(보정)</dt><dd>{fmt(x.ba.adjB, 2)}% → {fmt(x.ba.rawA, 2)}%</dd></div>
          <div><dt className="caption">감소율(보정 기준)</dt><dd>{pct0(x.red)}</dd></div>
        </dl>
        <div className="dm-chart dm-chart--s">
          <Chart ariaLabel="적용 전후" categories={['전 14일(단순)', '전 14일(구성 보정)', '후']} unit="%" fractionDigits={2} series={[{ name: DEF_TYPES[x.k], data: [x.ba.rawB, x.ba.adjB, x.ba.rawA], kind: 'bar', color: 'color-series-1' }]} />
        </div>
        <Hint>전 14일 단순 평균, 후 기간 제품 구성으로 보정한 전 값, 후 값입니다. 보정한 전 값과 후 값을 비교합니다.</Hint>
        <Decision title="효과 판정"><Choice k="effect" t={t} set={set} items={['효과 있음', '효과 없음', '확인 예정'].map((v) => ({ value: v, label: v }))} /></Decision>
      </>
    );
  },
  ({ t, set }) => {
    const it = stdItems(t);
    return (
      <>
        <Callout>반영할 항목 {it.length}개 · 체크하면 반영한 것으로 기록됩니다</Callout>
        <Decision title="반영 확인"><Checks k="std" t={t} set={set} items={it.map((s, i) => ({ value: i, label: s }))} /></Decision>
      </>
    );
  }
];

// ---------- golden ----------

const G: Body[] = [
  ({ a, t, set }) => {
    const w = t.data.w as Weights;
    const tw = w.def + w.sec + w.spd || 1;
    const row = (name: string, ww: Weights) => {
      const { L, G: GL } = gSet(a, t.data, ww);
      return (
        <tr key={name}><td>{name}</td><td className="n">{GL.length}</td><td className="n">{fmt(mean(GL.map((l) => l.defect)), 2)}% <span className="caption">(전체 {fmt(mean(L.map((l) => l.defect)), 2)})</span></td>
          <td className="n">{fmt(mean(GL.map((l) => l.sec / a.SECMED[l.prod])) * 100)}%</td><td className="n">{sgn(mean(GL.map((l) => l.speedDev)), 2)}</td></tr>
      );
    };
    const sl = (k: keyof Weights, label: string) => (
      <div className="dm-inline" key={k}>
        <span style={{ width: '10em' }}>{label}</span>
        <Slider style={{ flex: '1 1 0' }} min={0} max={100} step={10} value={w[k]} onChange={(v) => set('w', { ...w, [k]: v })} aria-label={label} />
        <strong className="num">{pct0(w[k] / tw)}</strong>
      </div>
    );
    return (
      <>
        <Decision title="평가 비중">{sl('def', '불량(낮을수록)')}{sl('sec', '원단위(낮을수록)')}{sl('spd', '속도(빠를수록)')}</Decision>
        <table className="dm-table">
          <thead><tr><th>기준</th><th className="n">골든 로트</th><th className="n">평균 불량률</th><th className="n">원단위(제품 중앙값=100%)</th><th className="n">속도(기준 대비, m/min)</th></tr></thead>
          <tbody>{row('지금 정한 비중', w)}{row('불량만 (100·0·0)', { def: 100, sec: 0, spd: 0 })}{row('에너지만 (0·100·0)', { def: 0, sec: 100, spd: 0 })}{row('속도만 (0·0·100)', { def: 0, sec: 0, spd: 100 })}</tbody>
        </table>
        <Hint>한 가지만 중시하면 다른 성과가 나빠지는 것을 볼 수 있습니다. 예를 들어 불량만 보면 속도가 느린 로트가 뽑힙니다.</Hint>
      </>
    );
  },
  ({ a, t, set }) => {
    const cp = changePoint(a, 'coolT');
    const cnt = (o: Record<string, unknown>) => gBase(a, { ...t.data, ...o }).length;
    return (
      <>
        {cp && <Callout>{md(a.days[cp.day].t)}부터 냉각롤 온도 평균이 {fmt(cp.a, 1)} → {fmt(cp.b, 1)}℃로 바뀌었습니다(자동 감지). 전체 기간을 쓰면 바뀌기 전 조건이 섞이고, 바뀐 뒤만 쓰면 로트 수가 줄어듭니다.</Callout>}
        <Decision title="대상">
          <div className="caption">제품</div>
          <Choice k="prod" t={t} set={set} items={['all', ...PKEYS].map((p) => ({ value: p, label: `${productName(p)} (${cnt({ prod: p })}로트)` }))} />
          <div className="caption">기간</div>
          <Choice k="period" t={t} set={set} items={[['all', '전체 30일'], ['before', '냉각롤 조건 변경 전'], ['after', `변경 후(${md(a.days[cp?.day ?? 21].t)}~)`]].map(([v, n]) => ({ value: v, label: `${n} (${cnt({ period: v })}로트)` }))} />
          <div className="caption">제외</div>
          <Checks k="excl" t={t} set={set} items={[
            { value: 'micro', label: `짧은 정지 4회 이상 로트 (${a.lots.filter((l) => l.micro >= 4).length}개)` },
            { value: 'change', label: `규격 교체 직후 로트 (${a.lots.filter((l) => l.afterChange).length}개)` }
          ]} />
          <div>대상 로트 <strong>{gBase(a, t.data).length}개</strong></div>
        </Decision>
      </>
    );
  },
  ({ a, t, set }) => {
    const { top, L, G: GL } = gSet(a, t.data);
    const rem = arr<number>(t.data.removed);
    return (
      <>
        <table className="dm-table">
          <thead><tr><th>제외</th><th className="n">순위</th><th>로트</th><th>제품</th><th className="n">점수</th><th className="n">불량률</th><th className="n">원단위(중앙값 대비)</th><th className="n">속도 차</th><th>확인할 점</th></tr></thead>
          <tbody>
            {top.map((x, i) => {
              const fl = gFlags(x.l, L);
              return (
                <tr key={x.l.id}>
                  <td><Checkbox checked={rem.includes(x.l.i)} onChange={(e) => set('removed', e.target.checked ? [...rem, x.l.i] : rem.filter((r) => r !== x.l.i))} aria-label={`${x.l.id} 제외`} /></td>
                  <td className="n">{i + 1}</td><td><LotLink l={x.l} /></td><td>{productName(x.l.prod)}</td><td className="n">{fmt(x.s, 2)}</td><td className="n">{fmt(x.l.defect, 2)}%</td>
                  <td className="n">{fmt((x.l.sec / a.SECMED[x.l.prod]) * 100)}%</td><td className="n">{sgn(x.l.speedDev, 1)}</td>
                  <td>{fl.length ? <StatusBadge level="info" label={fl.join(', ')} /> : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <Hint>로트 번호를 누르면 로트 추적에서 시간 흐름을 볼 수 있습니다. 표시가 없더라도 현장에서 특이 사항(시험 생산 등)이 있었던 로트는 뺍니다.</Hint>
        <Decision title="골든 로트"><span>자동 선정 {top.length}개 중 {rem.length}개 제외 → <strong>{GL.length}개</strong> 사용 <span className="caption">추천: 표시가 붙은 로트 제외</span></span></Decision>
      </>
    );
  },
  ({ a, t, set }) => {
    const D = gDiff(a, t.data);
    const feats = arr(t.data.feats);
    return (
      <>
        <div className="dm-chart dm-chart--s">
          <Chart ariaLabel="골든 로트와 나머지 차이" categories={D.map((x) => x.f.label.replace('카렌다 ', '').replace('(제품 기준 대비)', ''))} unit="σ" fractionDigits={2} thresholds={[{ name: '의미 있는 차이', value: 0.3, level: 'reference' }]} series={[
            { name: '평균 차이', data: D.map((x) => Math.abs(x.d)), kind: 'bar', color: 'color-series-1' },
            { name: '흩어짐 차이', data: D.map((x) => Math.max(0, x.sp)), kind: 'bar', color: 'color-series-2' }
          ]} />
        </div>
        <table className="dm-table">
          <thead><tr><th>관리</th><th>신호</th><th>원천</th><th className="n">평균 골든 / 나머지</th><th className="n">표준편차 골든 / 나머지</th><th className="n">평균 차이</th><th className="n">흩어짐 차이</th><th className="n">중요도</th></tr></thead>
          <tbody>
            {D.map((x) => (
              <tr key={x.id}>
                <td><Checkbox checked={feats.includes(x.id)} onChange={(e) => set('feats', e.target.checked ? [...feats, x.id] : feats.filter((f) => f !== x.id))} aria-label={x.f.label} /></td>
                <td>{x.f.label}{!x.f.ctrl && <SourceTag s="원료 관리" />}</td><td><SourceTag s={x.f.src} /></td>
                <td className="n">{fmt(x.mg, x.f.d)} / {fmt(x.mr, x.f.d)}</td><td className="n">{fmt(x.sg, x.f.d + 1)} / {fmt(x.sr, x.f.d + 1)}</td>
                <td className="n">{sgn(x.d, 2)}σ</td><td className="n">{sgn(x.sp, 2)}σ</td><td className="n"><strong>{fmt(x.score, 2)}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>
        <Decision title="관리할 신호"><span><strong>{feats.map((id) => FM[id].label).join(', ') || '없음'}</strong> <span className="caption">추천: 중요도 0.3 이상 최대 3개</span></span></Decision>
      </>
    );
  },
  ({ a, t, set }) => {
    const { L, G: GL } = gSet(a, t.data);
    return (
      <>
        <table className="dm-table">
          <thead><tr><th>신호</th><th style={{ width: '30%' }}>분포</th><th>권장 범위</th><th className="n">골든 P10~P90</th><th className="n">설비 한계(가정)</th><th>확인</th></tr></thead>
          <tbody>
            {arr(t.data.feats).map((id) => {
              const f = FM[id];
              const r = rangeOf(t, id)!;
              const all = L.map((l) => l[id as 'crRet'] as number);
              const gv = GL.map((l) => l[id as 'crRet'] as number);
              const lm = LIMITS[id];
              const bad = !(r.lo < r.hi) ? '하한 < 상한이어야 함' : lm && (r.lo < lm[0] || r.hi > lm[1]) ? '설비 한계 밖' : '';
              return (
                <tr key={id}>
                  <td>{f.label}<div className="tag">{f.tag}</div></td>
                  <td><RangeBar min={Math.min(...all)} max={Math.max(...all)} all={[quantile(all, 0.1), quantile(all, 0.9)]} rec={[quantile(gv, 0.1), quantile(gv, 0.9)]} frame={[r.lo, r.hi]} /></td>
                  <td><RangeInputs t={t} set={set} id={id} /></td>
                  <td className="n">{fmt(quantile(gv, 0.1), f.d)} ~ {fmt(quantile(gv, 0.9), f.d)}</td>
                  <td className="n">{lm ? `${lm[0]} ~ ${lm[1]}` : '—'}</td>
                  <td>{bad ? <StatusBadge level="warning" label={bad} /> : <StatusBadge level="normal" label="가능" />}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <Hint>테두리(지금 정한 범위)가 진한 막대(골든 로트 범위)와 거의 같으면 골든 로트 범위를 그대로 쓰는 것입니다. 너무 좁으면 다음 단계에서 범위 안 로트가 적게 나옵니다.</Hint>
      </>
    );
  },
  ({ a, t, set }) => {
    const { L, IN, OUT } = gVerify(a, t.data);
    const share = IN.length / (L.length || 1);
    const dI = mean(IN.map((l) => l.defect));
    const dO = mean(OUT.map((l) => l.defect));
    const rel = (X: Lot[]) => mean(X.map((l) => l.sec / a.SECMED[l.prod])) * 100;
    const warn = IN.length < 10 ? '범위 안 로트가 10개 미만이라 결과가 우연일 수 있습니다. 범위를 넓혀 보세요.' : share < 0.15 ? '범위 안 비율이 15% 미만입니다. 현장에서 지키기 어려운 범위일 수 있습니다.' : !(dI < dO) ? '범위 안 로트의 불량이 더 낮지 않습니다. 관리 신호를 다시 보세요.' : '';
    return (
      <>
        <div className="dm-kpis dm-kpis--4">
          <KpiCard label="범위 안 로트" value={IN.length} unit="개" footnote={`전체 ${L.length}개의 ${pct0(share)}`} />
          <KpiCard label="불량률 안" value={dI} unit="%" fractionDigits={2} footnote={`밖 ${fmt(dO, 2)}% · ${dI < dO ? `${fmt((1 - dI / dO) * 100)}% 낮음` : '차이 없음'}`} />
          <KpiCard label="원단위 안 (중앙값=100%)" value={rel(IN)} unit="%" footnote={`밖 ${fmt(rel(OUT))}%`} />
          <KpiCard label="속도 안 (기준 대비)" value={mean(IN.map((l) => l.speedDev))} unit="m/min" fractionDigits={2} footnote={`밖 ${sgn(mean(OUT.map((l) => l.speedDev)), 2)}`} />
        </div>
        {warn && <StatusBadge level="warning" label={warn} />}
        <div className="dm-chart dm-chart--m">
          <ScatterChart ariaLabel="범위 검증" xName="불량률 (%)" yName="원단위 (제품 중앙값=100%)" xDigits={1} yDigits={0} groups={[
            { name: '범위 안', color: 'color-series-1', points: IN.map((l) => ({ x: l.defect, y: (l.sec / a.SECMED[l.prod]) * 100, id: l.id })) },
            { name: '범위 밖', color: 'compare', hollow: true, points: OUT.map((l) => ({ x: l.defect, y: (l.sec / a.SECMED[l.prod]) * 100, id: l.id })) }
          ]} />
        </div>
        <Hint>파란 점(범위 안)이 왼쪽 아래(불량 낮고 원단위 낮음)에 모여 있으면 범위가 효과적입니다.</Hint>
        <Decision title="범위 확정"><Checks k="confirm" t={t} set={set} items={[{ value: 'ok', label: '검증 결과를 확인했고 이 범위를 확정합니다' }]} /></Decision>
      </>
    );
  },
  ({ a, t, set }) => {
    const live = liveCheck(a);
    const cur = new Map<string, number | null>(live.rows.map((r) => [r.f.id, r.value]));
    return (
      <>
        <table className="dm-table">
          <thead><tr><th>감시 규칙</th><th className="n">현재 값 (Historian 5분 평균, {productName(live.product)})</th><th>판정</th></tr></thead>
          <tbody>
            {arr(t.data.feats).map((id) => {
              const f = FM[id];
              const r = rangeOf(t, id)!;
              const x = cur.has(id) ? cur.get(id)! : null;
              const src = id === 'moisture' ? 'QMS 입고 시' : id === 'mixTime' ? '배치 완료 시' : 'Historian';
              return (
                <tr key={id}>
                  <td>{src} · {f.label} {fmt(r.lo, f.d)}~{fmt(r.hi, f.d)}{f.unit} 벗어나면 주의 알림</td>
                  <td className="n">{x == null ? <span className="no-data">{cur.has(id) ? terms.noData : '해당 없음'}</span> : `${fmt(x, f.d)} ${f.unit}`}</td>
                  <td>{x == null ? '—' : !live.running && (id === 'speedDev' || id === 'bbT') ? <StatusBadge level="info" label="라인 정지" /> : x < r.lo || x > r.hi ? <StatusBadge level="warning" label="범위 밖" /> : <StatusBadge level="normal" label="범위 안" />}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <Hint>지금 값이 범위 밖이면 알림과 함께 "권장 범위로 되돌리라"는 안내가 나갑니다. {live.stopNote ?? ''}</Hint>
        <Decision title="운영">
          <div className="caption">범위 재계산 주기</div>
          <Choice k="recalc" t={t} set={set} items={['월 1회', '분기 1회', '제품·레시피 변경 시'].map((v) => ({ value: v, label: v }))} />
          <span className="dm-inline">담당자 <Input size="small" style={{ width: '16em' }} value={String(t.data.owner ?? '')} onChange={(e) => set('owner', e.target.value)} placeholder="이름 또는 부서" aria-label="담당자" /></span>
          <Checks k="live" t={t} set={set} items={[{ value: 'ok', label: '위 감시 규칙을 알림 규칙에 등록했음' }]} />
        </Decision>
      </>
    );
  }
];

// ---------- energy ----------

const E: Body[] = [
  ({ a, t, set }) => {
    const ct = compTotals(a);
    const s = stateKwh(a);
    return (
      <>
        <div className="dm-row">
          <div>
            <div className="caption">계통별 30일 전력량 (MWh)</div>
            <div className="dm-chart dm-chart--s"><Chart ariaLabel="계통별 전력량" categories={ct.map((c) => c.n)} unit="MWh" fractionDigits={1} series={[{ name: '전력량', data: ct.map((c) => c.kwh / 1000), kind: 'bar', color: 'color-series-1' }]} /></div>
          </div>
          <div>
            <div className="caption">라인 상태별 전력량</div>
            <table className="dm-table">
              <thead><tr><th>상태</th><th className="n">전력량 (MWh)</th><th className="n">비중</th></tr></thead>
              <tbody>{[['운전 중', s.run], ['비계획 정지 중', s.stop], ['계획 정비 중', s.plan]].map(([n, v]) => <tr key={String(n)}><td>{n}</td><td className="n">{fmt(Number(v) / 1000, 1)}</td><td className="n">{fmt((Number(v) / a.ALL.kwh) * 100, 1)}%</td></tr>)}</tbody>
            </table>
            <Callout>비계획 정지가 운전 시간의 일부인데도 전력은 {fmt((s.stop / a.ALL.kwh) * 100, 1)}%를 씁니다. 멈춰 있어도 롤 가열이 켜져 있기 때문입니다.</Callout>
          </div>
        </div>
        <Decision title="주요 에너지 사용처(SEU)"><Checks k="seu" t={t} set={set} items={ct.map((c) => ({ value: c.k, label: `${c.n} ${fmt(c.share * 100, 1)}%` }))} /></Decision>
      </>
    );
  },
  ({ a, t, set }) => {
    const en = a.energy;
    const x0 = Math.min(...en.xs);
    const x1 = Math.max(...en.xs);
    return (
      <>
        <div className="dm-kpis dm-kpis--4">
          <KpiCard label="고정 부하" value={en.co[0] / 1000} unit="MWh/일" fractionDigits={1} footnote="생산과 무관하게 쓰는 전력" />
          <KpiCard label="톤당 전력" value={en.co[1]} unit="kWh/t" footnote="생산량에 비례하는 전력" />
          <KpiCard label="설명력 R²" value={en.r2} unit="" fractionDigits={2} footnote="0.6 이상이면 기준선으로 사용" />
          <KpiCard label="현재 원단위" value={a.ALL.sec} unit="kWh/t" footnote="30일" />
        </div>
        <div className="dm-chart dm-chart--m">
          <ScatterChart ariaLabel="기준선" xName="생산량 (t)" yName="전력량 (MWh)" xDigits={0} yDigits={0} line={{ from: [x0, (en.co[0] + en.co[1] * x0) / 1000], to: [x1, (en.co[0] + en.co[1] * x1) / 1000], label: '기준선' }}
            groups={[{ name: '일별 실적', color: 'color-series-1', points: a.days.map((d) => ({ x: en.xs[d.d], y: en.ys[d.d] / 1000, id: md(d.t) })) }]} />
        </div>
        <Hint>점선이 기준선입니다. 점선 위의 점은 그날 생산량에 비해 전력을 많이 쓴 날입니다.</Hint>
        <Decision title="원단위 개선 목표"><Choice k="target" t={t} set={set} items={[3, 5, 10].map((v) => ({ value: v, label: `${v}% → ${fmt(a.ALL.sec * (1 - v / 100))} kWh/t` }))} /></Decision>
      </>
    );
  },
  ({ a, t, set }) => {
    const ws = [...a.energy.wastes].sort((x, y) => y.amount - x.amount);
    return (
      <>
        <Checkbox.Group className="dm-kpis dm-kpis--4" value={arr(t.data.wastes)} onChange={(v) => set('wastes', v)}>
          {ws.map((w) => (
            <div className="dm-cand" key={w.key}>
              <Checkbox value={w.key}><strong>{w.name}</strong></Checkbox>
              <div className="dm-goal__value num">{krw(w.amount)} <span className="caption">/ 30일 · {terms.badges.demoOnly}</span></div>
              <div className="caption">{w.desc}</div>
            </div>
          ))}
        </Checkbox.Group>
        <Hint>금액은 30일 기준이며, 이 낭비를 전부 없앴을 때의 크기입니다. 실제 절감은 대책 단계에서 절감률을 곱해 계산합니다.</Hint>
        <Decision title="다룰 낭비"><span><strong>{arr(t.data.wastes).map((k) => wasteOf(a, k).name).join(', ') || '없음'}</strong> <span className="caption">추천: 금액 상위 2개</span></span></Decision>
      </>
    );
  },
  ({ a, t, set }) => {
    const en = a.energy;
    const conf = arr(t.data.conf);
    const part: Record<string, ReactNode> = {
      idle: (
        <table className="dm-table"><thead><tr><th>정지 사유(30분 이상)</th><th className="n">횟수</th><th className="n">시간 (h)</th><th className="n">롤 가열 비용</th></tr></thead>
          <tbody>{Object.entries(en.byR).sort((x, y) => y[1].cost - x[1].cost).map(([r, b]) => <tr key={r}><td>{r}</td><td className="n">{b.n}</td><td className="n">{fmt(b.min / 60, 1)}</td><td className="n">{krw(b.cost)}</td></tr>)}</tbody></table>
      ),
      peak: (
        <table className="dm-table"><thead><tr><th>상위 피크(15분)</th><th className="n">수요 전력 (kW)</th><th>직전 상태</th></tr></thead>
          <tbody>{en.top.map((b) => <tr key={b}><td>{mdhm(a.days[0].t + b * 15 * 60_000)}</td><td className="n">{fmt(a.Q15[b])}</td><td>{a.Q15S[b] ? <StatusBadge level="info" label="30분 이상 정지 후 재가동" /> : '운전 중'}</td></tr>)}</tbody></table>
      ),
      tou: <Callout>규격 교체 {a.stops.filter((s) => s.reason === '규격 교체').length}회 중 {en.touN}회가 최대부하 시간대(11시, 13~18시)에 걸쳤습니다. 교체 직후 롤 재승온과 반바리 기동이 비싼 시간대에 겹칩니다.</Callout>,
      excess: (
        <table className="dm-table"><thead><tr><th>기준선 초과일</th><th className="n">초과 (MWh)</th><th className="n">비가동 (h)</th><th>주요 정지 사유</th></tr></thead>
          <tbody>{a.days.filter((d) => en.res[d.d] > en.rs).sort((x, y) => en.res[y.d] - en.res[x.d]).map((d) => {
            const top = Object.entries(d.stopBy).sort((x, y) => y[1] - x[1])[0];
            return <tr key={d.d}><td>{md(d.t)}</td><td className="n">+{fmt(en.res[d.d] / 1000, 1)}</td><td className="n">{fmt(d.stopMin / 60, 1)}</td><td>{top ? `${top[0]} ${fmt(top[1] / 60, 1)} h` : '—'}</td></tr>;
          })}</tbody></table>
      )
    };
    return (
      <>
        <div className="dm-cands">
          {arr(t.data.wastes).map((k) => (
            <div className="dm-cand" key={k}>
              <div className="dm-inline"><strong>{wasteOf(a, k).name}</strong><span className="toolbar__spacer" />
                <Checkbox checked={conf.includes(k)} onChange={(e) => set('conf', e.target.checked ? [...conf, k] : conf.filter((c) => c !== k))}>원인을 확인함</Checkbox>
              </div>
              {part[k]}
            </div>
          ))}
        </div>
        <Hint>표에서 같은 사유가 반복되면 그것이 대책의 대상입니다. 날짜별 15분 수요는 에너지 분석(DMO-070)에서 봅니다.</Hint>
      </>
    );
  },
  ({ a, t, set }) => {
    const ms = arr(t.data.measures);
    const rate = (t.data.rate as Record<string, number>) ?? {};
    const total = sum(ms.map((k) => measureSaving(a, t, k)));
    return (
      <>
        <table className="dm-table">
          <thead><tr><th>적용</th><th>대책</th><th>대상 낭비</th><th>가정</th><th className="n">예상 절감(월, 시연용)</th></tr></thead>
          <tbody>
            {Object.keys(MEAS).map((k) => (
              <tr key={k}>
                <td><Checkbox checked={ms.includes(k)} onChange={(e) => set('measures', e.target.checked ? [...ms, k] : ms.filter((m) => m !== k))} aria-label={MEAS[k].name} /></td>
                <td>{MEAS[k].name}</td><td>{wasteOf(a, k).name}</td>
                <td><span className="dm-inline">{MEAS[k].unit} <InputNumber size="small" min={0} max={100} step={5} value={rate[k]} onChange={(v) => set(`rate.${k}`, Number(v))} aria-label={`${MEAS[k].name} 가정`} /></span></td>
                <td className="n">{krw(measureSaving(a, t, k))}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="dm-kpis dm-kpis--4">
          <KpiCard label="선택한 대책 절감(월)" value={total / 1000} unit="천 원" footnote="시연용 가상 단가 기준" />
          <KpiCard label="전력 비용 대비" value={(total / a.ALL.cost) * 100} unit="%" fractionDigits={1} footnote={`30일 전력 비용 ${krw(a.ALL.cost)}`} />
        </div>
        <Decision title="담당"><span className="dm-inline">담당자 <Input size="small" style={{ width: '16em' }} value={String(t.data.owner ?? '')} onChange={(e) => set('owner', e.target.value)} placeholder="이름 또는 부서" aria-label="담당자" /></span></Decision>
      </>
    );
  },
  ({ a, t, set }) => {
    const c = a.energy.cusum.map((v) => v / 1000);
    return (
      <>
        <div className="dm-chart dm-chart--m"><Chart ariaLabel="기준선 대비 누적 차이" categories={cats(a)} unit="누적 차이 MWh (실제 − 기준선)" fractionDigits={2} symbols thresholds={[{ name: '0', value: 0, level: 'reference' }]} series={[{ name: '누적 차이', data: c, color: 'color-series-1' }]} /></div>
        <Hint>지금까지 30일 누적은 {sgn(c[c.length - 1], 1)} MWh입니다(기준선은 이 30일로 만들었으므로 끝은 0 근처). 대책을 적용한 날 이후 선의 기울기가 아래로 꺾이는지 봅니다.</Hint>
        <Decision title="검증 계획">
          <div className="caption">검증 기간</div>
          <Choice k="mvPeriod" t={t} set={set} items={['4주', '8주'].map((v) => ({ value: v, label: v }))} />
          <div className="caption">판정 기준</div>
          <Choice k="mvCrit" t={t} set={set} items={['예상 절감의 50% 이상', '기준선 대비 3% 이상'].map((v) => ({ value: v, label: v }))} />
        </Decision>
      </>
    );
  },
  ({ a, t, set }) => {
    const it = eStd(a, t);
    return <Decision title="반영 확인"><Checks k="std" t={t} set={set} items={it.map((s, i) => ({ value: i, label: s }))} /></Decision>;
  }
];

export const STEP_BODIES: Record<Task['type'], Body[]> = { quality: Q, golden: G, energy: E };
