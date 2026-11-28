// DMO-080 설비 효율 (P3 frame, exception: one demo plant line whose losses come from MES stops plus
// short stops only the Historian speed signal shows; the company OEE hierarchy does not apply).
import { Chart } from '../../components/Chart';
import { KpiCard } from '../../components/KpiCard';
import { Panel } from '../../components/Panel';
import { StatusBadge } from '../../components/StatusBadge';
import { ADOPT_D, dailyKwhPerBatch, fmt, md, oeeLosses, sgn, type Analytics } from '../../data/demo/analytics';
import { Callout, PERIOD_TEXT, SourceTag, WithAnalytics } from './common';
import type { DemoScreenProps } from './types';

const BAR: Record<string, string> = { calendar: 'loss', excluded: 'loss', stop: 'stop', micro: 'micro', speed: 'speed', quality: 'quality', good: 'good' };

export function Oee({ layout }: DemoScreenProps) {
  return layout(<WithAnalytics>{(a) => <Body a={a} />}</WithAnalytics>);
}

function Body({ a }: { a: Analytics }) {
  const A = a.ALL;
  const o = oeeLosses(a);
  const cats = a.days.map((d) => md(d.t));
  const marker = [{ category: cats[ADOPT_D], label: '' }];
  const kb = dailyKwhPerBatch(a);
  return (
    <div className="dm-page">
      <div className="caption">MES 비가동 이력에 Historian 속도 신호와 QMS 불량을 더해 OEE 손실을 시간으로 나눕니다 · {PERIOD_TEXT}</div>
      <div className="dm-kpis dm-kpis--4">
        <KpiCard label="OEE(30일)" value={A.oee * 100} unit="%" fractionDigits={1} footnote={<>가동률 × 성능 × 품질 · <SourceTag s="MES·Historian·QMS" /></>} />
        <KpiCard label="가동률" value={A.avail * 100} unit="%" fractionDigits={1} footnote={`계획 시간 ${fmt(A.planned / 60)} h 중 운전 ${fmt(o.runH)} h`} />
        <KpiCard label="성능" value={A.perf * 100} unit="%" fractionDigits={1} footnote="실제 속도 ÷ 설계 최고 속도(제품 기준 +2 m/min)" />
        <KpiCard label="품질" value={A.qual * 100} unit="%" fractionDigits={2} footnote="양품 중량 ÷ 생산 중량 · QMS" />
      </div>
      <div className="dm-row">
        <Panel title="OEE 손실 구조" caption="30일 · 시간(h)">
          <table className="dm-table">
            <tbody>
              {o.structure.map((s) => (
                <tr key={s.name}>
                  <td style={{ width: '30%' }}>{s.name}</td>
                  <td><div className={`dm-bar dm-bar--${BAR[s.kind]}`}><span style={{ width: `${(s.hours / o.cal) * 100}%` }} /></div></td>
                  <td className="n num" style={{ width: '14%' }}>{fmt(s.hours, 1)} h</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Callout>속도를 높이면 성능은 오르지만 두께 불량과 짧은 정지가 함께 늘어납니다(품질 요인 분석 참조). 짧은 정지는 MES에 기록되지 않아 기존 OEE 보고에서는 "속도 손실"이나 "원인 불명"으로 섞입니다. Historian 속도 신호로 따로 떼어 내야 개선 대상이 보입니다.</Callout>
        </Panel>
        <Panel title="정지 원인 파레토" caption="시간 기준">
          <div className="dm-chart dm-chart--s">
            <Chart ariaLabel="정지 원인 파레토" categories={o.pareto.map((p) => p.name)} unit="h" fractionDigits={1} series={[
              { name: 'MES 기록', data: o.pareto.map((p) => (p.src === 'MES' ? p.hours : null)), kind: 'bar', stack: 'p', color: 'color-series-2' },
              { name: 'Historian 검출', data: o.pareto.map((p) => (p.src === 'Historian' ? p.hours : null)), kind: 'bar', stack: 'p', color: 'color-series-6' }
            ]} />
          </div>
          <table className="dm-table">
            <thead><tr><th>원인</th><th>원천</th><th className="n">횟수</th><th className="n">시간 (h)</th><th className="n">회당 (분)</th></tr></thead>
            <tbody>
              {o.pareto.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td><SourceTag s={p.src} />{p.src === 'Historian' && <StatusBadge level="info" label="MES 미기록" />}</td>
                  <td className="n num">{fmt(p.count)}</td><td className="n num">{fmt(p.hours, 1)}</td><td className="n num">{fmt((p.hours * 60) / Math.max(1, p.count))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>
      <div className="dm-row">
        <Panel title="일별 OEE" caption={`세로선: 냉각롤 조건 변경(${cats[ADOPT_D]})`}>
          <div className="dm-chart dm-chart--m">
            <Chart ariaLabel="일별 OEE" categories={cats} unit="%" fractionDigits={1} markers={marker} symbols series={[
              { name: 'OEE', data: a.days.map((d) => d.oee * 100), color: 'color-series-1' },
              { name: '가동률', data: a.days.map((d) => d.avail * 100), color: 'color-series-2' },
              { name: '품질', data: a.days.map((d) => d.qual * 100), color: 'color-series-3' }
            ]} />
          </div>
        </Panel>
        <Panel title="작업 조 비교" caption="로트 시작 시각 기준">
          <table className="dm-table">
            <thead><tr><th>조</th><th className="n">로트</th><th className="n">불량률</th><th className="n">기포 불량</th><th className="n">혼련 시간</th><th className="n">배치당 전력</th><th className="n">짧은 정지/로트</th><th className="n">속도(기준 대비)</th></tr></thead>
            <tbody>
              {o.shifts.map((s) => (
                <tr key={s.id}>
                  <td>{s.name}</td><td className="n num">{s.n}</td><td className="n num">{fmt(s.def, 2)}%</td><td className="n num">{fmt(s.bub, 2)}%</td>
                  <td className="n num">{s.id === 'C' ? <strong>{fmt(s.mix)}초</strong> : `${fmt(s.mix)}초`}</td><td className="n num">{fmt(s.kb, 2)} kWh</td>
                  <td className="n num">{fmt(s.micro, 2)}</td><td className="n num">{sgn(s.sp, 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Callout>야간 조는 혼련 시간이 길고 배치당 전력이 높지만 기포 불량은 낮아지지 않았습니다(개선 제안 R7). 반바리 배치당 전력은 기간 내내 오르고 있습니다(R8).</Callout>
          <div className="dm-chart dm-chart--s">
            <Chart ariaLabel="반바리 배치당 전력" categories={cats} unit="반바리 배치당 전력 kWh (EMS)" fractionDigits={2} symbols series={[{ name: '배치당 전력', data: kb, color: 'color-series-1' }]} />
          </div>
        </Panel>
      </div>
    </div>
  );
}
