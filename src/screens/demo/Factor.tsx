// DMO-050 품질 요인 분석 (P11 frame, exception: factors are lot-level process, raw-material and shift
// conditions of the demo plant ranked by η² over five bins, not the company defect model).
import type { ReactNode } from 'react';
import { Button } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Chart, ScatterChart } from '../../components/Chart';
import { Panel } from '../../components/Panel';
import { button } from '../../config';
import { PKEYS, TARGETS, factorFinding, factorRank, fmt, lotsOf, productName, strength, type Analytics, type TargetKey } from '../../data/demo/analytics';
import { findingStore } from '../../data/demo/stores';
import { FilterBar } from '../../patterns/common/FilterBar';
import { useFilterState } from '../../patterns/common/filters';
import { useRefs } from '../../patterns/common/hooks';
import { downloadCsv } from '../../patterns/common/format';
import type { FieldDef } from '../../patterns/common/types';
import { useShellLink } from '../../shell/links';
import { EngineResult, Hint, PERIOD_TEXT, SourceTag, WithAnalytics } from './common';
import type { DemoScreenProps } from './types';

const PCOLORS = ['color-series-1', 'color-series-2', 'color-series-3', 'color-series-6'];

export function Factor({ def, layout }: DemoScreenProps) {
  const filters = def.filters as FieldDef[];
  const { values, apply } = useFilterState(filters);
  const { options } = useRefs(filters, []);
  const target = (String(values.target ?? 'defect') as TargetKey) in TARGETS ? (String(values.target ?? 'defect') as TargetKey) : 'defect';
  const prod = values.product ? String(values.product) : 'all';
  return <WithAnalytics>{(a) => <Body a={a} target={target} prod={prod} layout={layout} conditions={<FilterBar filters={filters} values={values} refOptions={options} onSubmit={apply} />} />}</WithAnalytics>;
}

function Body({ a, target, prod, layout, conditions }: { a: Analytics; target: TargetKey; prod: string; layout: DemoScreenProps['layout']; conditions: ReactNode }) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const link = useShellLink();
  const lots = lotsOf(a, prod);
  const rank = factorRank(lots, target);
  const T = TARGETS[target];
  const featId = rank.some((x) => x.f.id === params.get('feat')) ? params.get('feat')! : rank[0].f.id;
  const fd = factorFinding(rank, target, featId, lots.length);
  const sel = fd.sel;
  const f = sel.f;
  const maxEta = Math.max(...rank.map((x) => x.eta), 0.01);
  const pick = (id: string) =>
    setParams((p) => {
      const n = new URLSearchParams(p);
      n.set('feat', id);
      return n;
    }, { replace: true });
  const exportCsv = () =>
    downloadCsv(`DMO-050_요인순위_${target}.csv`, [
      { field: 'label', label: '요인' }, { field: 'src', label: '원천' }, { field: 'eta', label: '영향도(η²)', format: 'number', fractionDigits: 3 },
      { field: 'r', label: '상관(r)', format: 'number', fractionDigits: 3 }, { field: 'worst', label: '가장 나쁜 구간' }, { field: 'worstMean', label: `${T.label}(${T.unit})`, format: 'number', fractionDigits: T.d }
    ], rank.map((x) => ({ label: x.f.label, src: x.f.src, eta: x.eta, r: x.r, worst: `${x.worst.label} ${x.f.unit}`, worstMean: x.worst.mean })), {});
  const bins = sel.B;
  const isWorst = (i: number) => bins[i] === sel.worst;
  return layout(
    <div className="dm-page">
      <div className="caption">로트별로 공정 조건(Historian)·원료(QMS)·작업 조(MES)를 결과(QMS·EMS)와 맞대어, 어떤 조건이 결과를 가장 많이 설명하는지 줄 세웁니다 · {PERIOD_TEXT}</div>
      <div className="dm-row dm-row--wide-right">
        <Panel title="요인 순위" caption={`${T.label} 기준 · ${productName(prod)} · 로트 ${lots.length}개`} extra={<Button icon={<DownloadOutlined />} onClick={exportCsv}>{button('내보내기')}</Button>}>
          <table className="dm-table">
            <thead><tr><th>요인</th><th>원천</th><th>영향도(η²)</th><th className="n">상관(r)</th><th>결과가 가장 나쁜 구간</th></tr></thead>
            <tbody>
              {rank.map((x) => (
                <tr key={x.f.id} className={`is-click${x.f.id === featId ? ' is-sel' : ''}`} onClick={() => pick(x.f.id)}>
                  <td>{x.f.label}{x.ushape && <div className="caption">양쪽 끝이 나쁨 · 적정 범위 있음</div>}</td>
                  <td><SourceTag s={x.f.src} /></td>
                  <td>
                    <div className="dm-inline"><div className="dm-bar" style={{ flex: '1 1 0' }}><span style={{ width: `${(x.eta / maxEta) * 100}%` }} /></div><span className="num">{fmt(x.eta, 2)}</span></div>
                    <div className="caption">{strength(x.eta)}</div>
                  </td>
                  <td className="n num">{x.r == null ? '—' : fmt(x.r, 2)}</td>
                  <td>{x.worst.label} {x.f.unit}<div className="caption">{fmt(x.worst.mean, T.d)}{T.unit} · {x.worst.n}로트</div></td>
                </tr>
              ))}
            </tbody>
          </table>
          <Hint>영향도(η²)는 요인을 5개 구간으로 나눴을 때 결과 차이로 설명되는 비율입니다(0~1). 상관(r)은 직선 관계만 잡아서, 적정 범위가 있는 U자 관계는 r이 작아도 η²가 큽니다. 통계적 관련성이며 원인을 확정하지 않습니다.</Hint>
        </Panel>
        <div className="dm-stack">
          <Panel title={`${f.label} × ${T.label}`} caption="점 하나가 로트 하나 · 누르면 로트 추적으로 이동">
            <div className="dm-chart dm-chart--m">
              {f.cat ? (
                <Chart ariaLabel="작업 조별 평균" categories={bins.map((b) => b.label)} unit={T.unit} fractionDigits={T.d} series={[{ name: T.label, data: bins.map((b) => b.mean), kind: 'bar', color: 'color-series-1' }]} />
              ) : (
                <ScatterChart
                  ariaLabel="요인 산점도" xName={`${f.label} (${f.unit})`} yName={`${T.label} (${T.unit})`} xDigits={f.d === 2 ? 2 : 1} yDigits={T.d > 1 ? 1 : 0}
                  band={{ from: sel.worst.lo ?? 0, to: sel.worst.hi ?? 0, label: '결과가 가장 나쁜 구간' }} hline={{ value: sel.my, label: `전체 평균 ${fmt(sel.my, T.d)}` }}
                  groups={PKEYS.filter((k) => prod === 'all' || prod === k).map((k, i) => ({ name: productName(k), color: PCOLORS[i], points: lots.filter((l) => l.prod === k).map((l) => ({ x: l[f.id] as number, y: l[target] as number, id: l.id })) }))}
                  onPick={(id) => navigate(link('DMO-040', { lot: id }))}
                />
              )}
            </div>
          </Panel>
          <Panel title={`구간별 ${T.label}`} caption="괄호 안 숫자는 로트 수">
            <div className="dm-chart dm-chart--s">
              <Chart
                ariaLabel="구간별 평균" categories={bins.map((b) => `${b.label}${f.unit ? ' ' + f.unit : ''} (${b.n})`)} unit={T.unit} fractionDigits={T.d}
                series={[
                  { name: '구간 평균', data: bins.map((b, i) => (isWorst(i) ? null : b.mean)), kind: 'bar', color: 'color-series-1', stack: 'b' },
                  { name: '가장 나쁜 구간', data: bins.map((b, i) => (isWorst(i) ? b.mean : null)), kind: 'bar', color: 'color-series-4', stack: 'b' }
                ]}
              />
            </div>
          </Panel>
          <EngineResult kind="원인 후보" target={`${T.label} · ${productName(prod)}`} conclusion={fd.text} confidence={fd.confidence} evidence={fd.evidence} decisionKey={`factor:${target}:${prod}:${f.id}`} store={findingStore} />
        </div>
      </div>
    </div>,
    { conditions }
  );
}
