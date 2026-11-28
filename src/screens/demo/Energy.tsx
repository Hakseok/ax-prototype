// DMO-070 에너지 분석 (P3 frame, exception: the demo plant line power by circuit joined with MES stops
// — production baseline, idle power and restart peaks — instead of the company energy files).
import type { ReactNode } from 'react';
import { Chart, ScatterChart } from '../../components/Chart';
import { KpiCard } from '../../components/KpiCard';
import { MoneyCard } from '../../components/MoneyCard';
import { Panel } from '../../components/Panel';
import { COMP, DAYS, T0, energyDay, flaggedDays, fmt, hm, krw, md, mdhm, peakDay, touTotals, type Analytics } from '../../data/demo/analytics';
import { DAY, parseTime } from '../../data/time';
import { FilterBar } from '../../patterns/common/FilterBar';
import { useFilterState } from '../../patterns/common/filters';
import type { FieldDef } from '../../patterns/common/types';
import { Hint, PERIOD_TEXT, SourceTag, WithAnalytics } from './common';
import type { DemoScreenProps } from './types';

const COMP_COLORS = ['color-series-1', 'color-series-2', 'color-series-6', 'color-series-3', 'color-series-other'];

export function Energy({ def, layout }: DemoScreenProps) {
  const filters = def.filters as FieldDef[];
  const { values, apply } = useFilterState(filters);
  return (
    <WithAnalytics>
      {(a) => <Body a={a} day={String(values.day ?? '')} layout={layout} conditions={<FilterBar filters={filters} values={values} refOptions={{}} onSubmit={apply} />} />}
    </WithAnalytics>
  );
}

function Body({ a, day, layout, conditions }: { a: Analytics; day: string; layout: DemoScreenProps['layout']; conditions: ReactNode }) {
  const E = a.energy;
  const A = a.ALL;
  const peak = peakDay(a);
  const picked = day ? Math.floor((parseTime(day) + 6 * 3_600_000 - T0) / DAY) : -1;
  const inRange = picked >= 0 && picked < DAYS;
  const dIdx = inRange ? picked : peak.d;
  const ed = energyDay(a, dIdx);
  const cats = a.days.map((d) => md(d.t));
  const qc = ed.slots.map((s) => hm(s.t));
  const peakAreas: { from: string; to: string; label?: string }[] = [];
  ed.slots.forEach((s, i) => {
    if (s.tou === 'P' && (i === 0 || ed.slots[i - 1].tou !== 'P')) {
      let j = i;
      while (j + 1 < ed.slots.length && ed.slots[j + 1].tou === 'P') j++;
      peakAreas.push({ from: qc[i], to: qc[j], label: peakAreas.length ? '' : '최대부하' });
    }
  });
  const flagged = flaggedDays(a);
  const tou = touTotals(a);
  const xs = E.xs;
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const flagSet = new Set(flagged.map((f) => Number(f.id)));
  return layout(
    <div className="dm-page">
      <div className="caption">EMS 전력을 MES 생산량·비가동, Historian 운전 상태와 맞대어 원단위·기준선·대기 전력·최대수요를 봅니다 · {PERIOD_TEXT}</div>
      <div className="dm-kpis dm-kpis--5">
        <KpiCard label="전력량(30일)" value={A.kwh / 1000} unit="MWh" fractionDigits={1} footnote={<>평균 {fmt(A.kwh / DAYS / 1000, 1)} MWh/일 · <SourceTag s="EMS" /></>} />
        <MoneyCard label="전력 비용(30일)" amount={A.cost} footnote={`평균 단가 ${fmt(a.AVG_PRICE, 1)}원/kWh (시간대 가중)`} />
        <KpiCard label="에너지 원단위" value={A.sec} unit="kWh/t" footnote={<>생산량 {fmt(A.kg / 1000)} t · <SourceTag s="EMS÷MES" /></>} />
        <KpiCard label="최대수요(15분)" value={peak.peak} unit="kW" footnote={`${mdhm(peak.peakAt)} · 재가동 직후`} />
        <MoneyCard label="비가동 중 전력 비용" amount={A.idleCost} footnote={`${fmt((A.idleCost / A.cost) * 100, 1)}% · 라인이 멈춘 동안 쓴 전력`} />
      </div>
      <div className="dm-row">
        <Panel title="생산량–전력량 기준선" caption={`일별 · 기준선 = ${fmt(E.co[0] / 1000, 1)} MWh + ${fmt(E.co[1] / 1000, 3)} MWh/t × 생산량 (회귀, R² ${fmt(E.r2, 2)})`}>
          <div className="dm-chart dm-chart--m">
            <ScatterChart
              ariaLabel="생산량 전력량 기준선" xName="생산량 (t)" yName="전력량 (MWh)" xDigits={0} yDigits={0}
              line={{ from: [x0, (E.co[0] + E.co[1] * x0) / 1000], to: [x1, (E.co[0] + E.co[1] * x1) / 1000], label: '기준선' }}
              groups={[
                { name: '일별 실적', color: 'color-series-1', points: a.days.filter((d) => !flagSet.has(d.d)).map((d) => ({ x: xs[d.d], y: E.ys[d.d] / 1000, id: md(d.t) })) },
                { name: '기준선보다 많이 쓴 날', color: 'color-series-4', hollow: true, points: a.days.filter((d) => flagSet.has(d.d)).map((d) => ({ x: xs[d.d], y: E.ys[d.d] / 1000, id: md(d.t) })) }
              ]}
            />
          </div>
          <Hint>점선은 생산량에 맞는 적정 사용량입니다. 점선보다 위에 있는 날(속 빈 점)은 생산과 무관한 낭비가 있었던 날입니다. 아래 표에서 그날의 정지 사유를 확인합니다.</Hint>
          <table className="dm-table">
            <thead><tr><th>기준선 초과일</th><th className="n">실적 (MWh)</th><th className="n">기준선 대비 (MWh)</th><th className="n">비가동 (h)</th><th>주요 정지 사유</th></tr></thead>
            <tbody>
              {flagged.length ? flagged.map((f) => (
                <tr key={f.id}><td>{f.day}</td><td className="n num">{fmt(f.mwh, 1)}</td><td className="n num">+{fmt(f.over, 1)}</td><td className="n num">{fmt(f.stopH, 1)}</td><td>{f.top}</td></tr>
              )) : <tr><td colSpan={5} className="caption">없음</td></tr>}
            </tbody>
          </table>
        </Panel>
        <Panel title="계통별 전력량" caption={`일별 MWh · EMS 계측 ${COMP.length}개 계통`}>
          <div className="dm-chart dm-chart--m">
            <Chart ariaLabel="계통별 일별 전력량" categories={cats} unit="MWh" fractionDigits={1} series={COMP.map(([k, n], i) => ({ name: n, data: a.days.map((d) => d.comp[k] / 1000), kind: 'bar' as const, stack: 'c', color: COMP_COLORS[i] }))} />
          </div>
          <table className="dm-table">
            <thead><tr><th>요금 시간대 (시연용 단가)</th><th className="n">전력량 (MWh)</th><th className="n">비중</th><th className="n">비용</th><th className="n">그중 비가동 (MWh)</th></tr></thead>
            <tbody>
              {tou.map((t) => (
                <tr key={t.id}><td>{t.name} <span className="caption">({t.price}원/kWh)</span></td><td className="n num">{fmt(t.kwh / 1000, 1)}</td><td className="n num">{fmt(t.share * 100, 1)}%</td><td className="n num">{krw(t.cost)}</td><td className="n num">{fmt(t.idleKwh / 1000, 1)}</td></tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>
      <Panel title="15분 수요 전력" caption={`${md(ed.day.t)} 생산일(06시 시작)${!inRange && day ? ' · 고른 날이 분석 기간 밖이라 최대수요가 가장 큰 날을 보입니다' : ''} · 음영: 최대부하 시간대`}>
        <div className="dm-chart dm-chart--m">
          <Chart
            ariaLabel="15분 수요 전력" categories={qc} unit="kW" areas={peakAreas}
            series={[
              { name: '운전 중', data: ed.slots.map((s) => (s.kind === 'run' ? s.kw : null)), kind: 'bar', stack: 'q', color: 'color-series-1' },
              { name: '정지 후 재가동 15분 (롤 승온 + 반바리 기동 겹침)', data: ed.slots.map((s) => (s.kind === 'restart' ? s.kw : null)), kind: 'bar', stack: 'q', color: 'color-series-4' },
              { name: '라인 정지 중', data: ed.slots.map((s) => (s.kind === 'idle' ? s.kw : null)), kind: 'bar', stack: 'q', color: 'compare' }
            ]}
          />
        </div>
        <Hint>분홍 막대(재가동 직후)가 하루 최대값을 만들면 기동 순서를 바꿔 기본요금을 줄일 수 있습니다. 회색 막대(정지 중)가 높으면 멈춰 있는 동안 전력이 새고 있습니다.</Hint>
        <div className="caption">
          {md(ed.day.t)} 최대 {fmt(ed.day.peak)} kW({hm(ed.day.peakAt)}) · 전력량 {fmt(ed.day.kwh / 1000, 1)} MWh · 비가동 {fmt(ed.day.stopMin / 60, 1)} h (
          {Object.entries(ed.day.stopBy).map(([r, m]) => `${r} ${m}분`).join(', ') || '없음'})
        </div>
      </Panel>
    </div>,
    { conditions }
  );
}
