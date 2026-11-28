// DMO-060 최적 운전 조건 (P11 frame, exception: golden lots — low defect and low energy — give the
// recommended range of each signal; the template's problem/normal lot model does not fit).
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ScatterChart } from '../../components/Chart';
import { KpiCard } from '../../components/KpiCard';
import { MoneyCard } from '../../components/MoneyCard';
import { Panel } from '../../components/Panel';
import { StatusBadge } from '../../components/StatusBadge';
import { KEYF, FM, PKEYS, PROD, fmt, goldenFinding, mdhm, productName, type Analytics } from '../../data/demo/analytics';
import { findingStore } from '../../data/demo/stores';
import { FilterBar } from '../../patterns/common/FilterBar';
import { useFilterState } from '../../patterns/common/filters';
import { useRefs } from '../../patterns/common/hooks';
import type { FieldDef } from '../../patterns/common/types';
import { useShellLink } from '../../shell/links';
import { EngineResult, Hint, PERIOD_TEXT, RangeBar, SourceTag, WithAnalytics } from './common';
import type { DemoScreenProps } from './types';

export function Golden({ def, layout }: DemoScreenProps) {
  const filters = def.filters as FieldDef[];
  const { values, apply } = useFilterState(filters);
  const { options } = useRefs(filters, []);
  const pk = PKEYS.includes(String(values.product)) ? String(values.product) : 'all';
  return <WithAnalytics>{(a) => <Body a={a} pk={pk} layout={layout} conditions={<FilterBar filters={filters} values={values} refOptions={options} onSubmit={apply} />} />}</WithAnalytics>;
}

function Body({ a, pk, layout, conditions }: { a: Analytics; pk: string; layout: DemoScreenProps['layout']; conditions: ReactNode }) {
  const navigate = useNavigate();
  const link = useShellLink();
  const gf = goldenFinding(a, pk);
  const { G, mIn, mOut, sIn, sOut, bQ, bE } = gf.summary;
  const golden = [...G.G].sort((x, y) => x.defect - y.defect);
  return layout(
    <div className="dm-page">
      <div className="caption">불량은 낮고 에너지 원단위도 낮았던 로트(골든 로트)의 운전 조건을 찾아 권장 범위로 제시합니다 · {PERIOD_TEXT}</div>
      <div className="dm-kpis dm-kpis--4">
        <KpiCard label="골든 로트" value={G.G.length} unit={`개 / ${G.L.length}`} footnote={<>불량률 하위 40%(≤{fmt(a.GDQ, 2)}%)이면서 원단위가 제품 중앙값 이하 · <SourceTag s="QMS·EMS" /></>} />
        <KpiCard label="권장 범위 안 로트 불량률" value={mIn} unit="%" fractionDigits={2} footnote={`밖 로트 ${fmt(mOut, 2)}% · 안 ${G.IN.length}개 / 밖 ${G.OUT.length}개`} />
        <KpiCard label="권장 범위 안 로트 원단위" value={sIn} unit="kWh/t" footnote={`밖 로트 ${fmt(sOut)} kWh/t`} />
        <MoneyCard label="범위를 지켰다면 (30일 추정)" amount={bQ + bE} classes={[{ kind: '추정', amount: bQ + bE }]} footnote={`불량 ${fmt(bQ / 1e6, 1)} + 전력 ${fmt(bE / 1e6, 1)} 백만 원 · 상한 추정`} />
      </div>
      <Panel
        title="신호별 권장 범위"
        caption={`${productName(pk)} · 판단 기준: 핵심 ${KEYF.length}개(${KEYF.map((k) => FM[k].label).join(', ')})가 모두 권장 범위 안`}
      >
        <table className="dm-table">
          <thead>
            <tr><th>신호</th><th>원천 · 태그</th><th style={{ width: '30%' }}>분포 (회색: 전체 P10~P90, 진한 막대: 권장 범위, 세로선: 최근 7일 평균)</th><th className="n">권장 범위</th><th className="n">권장 설정(중앙값)</th><th className="n">최근 7일 평균</th><th>판정</th></tr>
          </thead>
          <tbody>
            {G.rows.map((r) => (
              <tr key={r.f.id}>
                <td>{r.f.label}{KEYF.includes(r.f.id) && <SourceTag s="핵심" />}{!r.f.ctrl && <div className="caption">원료 조건 · 운전 조정 불가</div>}</td>
                <td><SourceTag s={r.f.src} /><div className="tag">{r.f.tag}</div></td>
                <td>
                  <RangeBar min={r.min} max={r.max} all={[r.a10, r.a90]} rec={[r.g10, r.g90]} mark={r.rec} />
                  <div className="caption num dm-inline" style={{ justifyContent: 'space-between' }}><span>{fmt(r.min, r.f.d)}</span><span>{fmt(r.max, r.f.d)}</span></div>
                </td>
                <td className="n num">{fmt(r.g10, r.f.d)} ~ {fmt(r.g90, r.f.d)} {r.f.unit}</td>
                <td className="n num"><strong>{fmt(r.gmed, r.f.d)}</strong> {r.f.unit}</td>
                <td className="n num">{r.rec == null ? '—' : `${fmt(r.rec, r.f.d)} ${r.f.unit}`}<div className="caption">{r.recN}로트</div></td>
                <td>{r.st === 'warning' ? <StatusBadge level="warning" label="권장 범위 밖" /> : r.st === 'none' ? <span className="caption">최근 생산 없음</span> : <StatusBadge level="normal" label="범위 안" />}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <Hint>
          진한 막대(권장 범위)가 회색 막대(전체 로트)보다 좁고 한쪽에 치우쳐 있으면 그 신호를 관리하면 효과가 큽니다. 세로선(최근 7일 평균)이 진한 막대 밖이면 지금 운전이 최적 조건에서 벗어나 있습니다. 권장 범위는 과거 로트에서 나온 통계적 범위이며 설비 설계 한계와 다를 수 있습니다. 온도 조건은 제품 공통으로 보고, 라인 속도는 제품 기준 속도({PKEYS.map((k) => `${productName(k)} ${PROD.get(k)!.speed}`).join(' · ')} m/min) 대비 차이로 봅니다.
        </Hint>
      </Panel>
      <div className="dm-row">
        <div className="dm-stack">
          <Panel title="권장 범위 안·밖 로트 비교" caption="불량률 × 원단위 · 점을 누르면 로트 추적">
            <div className="dm-chart dm-chart--m">
              <ScatterChart
                ariaLabel="권장 범위 안밖 로트" xName="불량률 (%)" yName="원단위 (kWh/t)" xDigits={1} yDigits={0}
                groups={[
                  { name: `핵심 ${KEYF.length}개 모두 범위 안`, color: 'color-series-1', points: G.IN.map((l) => ({ x: l.defect, y: l.sec, id: l.id })) },
                  { name: '하나 이상 범위 밖', color: 'compare', hollow: true, points: G.OUT.map((l) => ({ x: l.defect, y: l.sec, id: l.id })) }
                ]}
                onPick={(id) => navigate(link('DMO-040', { lot: id }))}
              />
            </div>
          </Panel>
          <EngineResult kind="권장 조건" target={productName(pk)} conclusion={gf.text} confidence={gf.confidence} evidence={gf.evidence} decisionKey={`golden:${pk}`} store={findingStore} />
        </div>
        <Panel title="골든 로트" caption="불량률 낮은 순">
          <div className="dm-scroll" style={{ maxHeight: '60vh' }}>
            <table className="dm-table">
              <thead><tr><th>로트</th><th>시작</th><th className="n">불량률 (%)</th><th className="n">원단위 (kWh/t)</th><th className="n">리턴 온도 (℃)</th><th className="n">냉각롤 (℃)</th></tr></thead>
              <tbody>
                {golden.map((l) => (
                  <tr key={l.id}>
                    <td><Link to={link('DMO-040', { lot: l.id })}>{l.id}</Link></td>
                    <td className="num">{mdhm(l.t0)}</td>
                    <td className="n num">{fmt(l.defect, 2)}</td><td className="n num">{fmt(l.sec)}</td><td className="n num">{fmt(l.crRet, 1)}</td><td className="n num">{fmt(l.coolT, 1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </div>,
    { conditions }
  );
}
