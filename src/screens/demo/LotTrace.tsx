// DMO-040 로트 추적 (P7 frame, exception: one lot across four systems on the same time axis).
import { Fragment, useMemo, useState } from 'react';
import { Button, Checkbox, Select } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import { useSearchParams } from 'react-router-dom';
import { Chart } from '../../components/Chart';
import { DataGrid, type GridColumn } from '../../components/DataGrid';
import { Panel } from '../../components/Panel';
import { StatusBadge } from '../../components/StatusBadge';
import { button } from '../../config';
import {
  COMP, PKEYS, PROD, SHIFT_NAME, defaultLot, fmt, hm, krw, lotDiag, lotLanes, lotLevel, lotSummary, mdhm, productName, sgn, type Analytics, type Lot
} from '../../data/demo/analytics';
import { formatDateTime } from '../../data/time';
import { downloadCsv } from '../../patterns/common/format';
import { EngineResult, SourceTag, WithAnalytics } from './common';
import type { DemoScreenProps } from './types';

export function LotTrace({ layout }: DemoScreenProps) {
  return <WithAnalytics>{(a) => <Body a={a} layout={layout} />}</WithAnalytics>;
}

function Body({ a, layout }: { a: Analytics; layout: DemoScreenProps['layout'] }) {
  const [params, setParams] = useSearchParams();
  const [prod, setProd] = useState('all');
  const [bad, setBad] = useState(false);
  const lot = a.allLots.find((l) => l.id === params.get('lot')) ?? defaultLot(a);
  const list = useMemo(
    () => [...a.allLots].reverse().filter((l) => (prod === 'all' || l.prod === prod) && (!bad || l.defect >= 2.5)),
    [a, prod, bad]
  );
  const rows = list.map((l) => ({ id: l.id, start: mdhm(l.t0), product: productName(l.prod), defect: l.running ? null : l.defect, level: l.running ? null : lotLevel(l) }));
  const cols: GridColumn[] = [
    { field: 'id', label: '로트', flex: 1.4 },
    { field: 'start', label: '시작', flex: 0.9 },
    { field: 'product', label: '제품', flex: 1.1 },
    {
      field: 'defect', label: '불량률 (%)', flex: 0.9, align: 'right',
      renderer: (v, r) => (v == null ? <span className="caption">진행 중</span> : r.level === 'normal' ? <span className="num">{fmt(v as number, 2)}</span> : <StatusBadge level={r.level as 'warning'} label={fmt(v as number, 2)} />)
    }
  ];
  const select = (id: string) =>
    setParams((p) => {
      const n = new URLSearchParams(p);
      n.set('lot', id);
      return n;
    }, { replace: true });
  const exportCsv = () =>
    downloadCsv('DMO-040_로트목록.csv', [
      { field: 'id', label: '로트' }, { field: 'start', label: '시작' }, { field: 'product', label: '제품' }, { field: 'defect', label: '불량률(%)', format: 'number', fractionDigits: 2 }
    ], rows, {});
  return layout(
    <div className="dm-row dm-row--side">
      <Panel title="로트" caption={`${list.length}개 · 최신순`} extra={<Button icon={<DownloadOutlined />} onClick={exportCsv}>{button('내보내기')}</Button>}>
        <div className="dm-inline">
          <Select size="small" value={prod} onChange={setProd} style={{ minWidth: '12em' }} options={[{ value: 'all', label: '전체 제품' }, ...PKEYS.map((k) => ({ value: k, label: productName(k) }))]} aria-label="제품" />
          <Checkbox checked={bad} onChange={(e) => setBad(e.target.checked)}>불량 2.5% 이상</Checkbox>
        </div>
        <div className="dm-lotlist"><DataGrid ariaLabel="로트 목록" columns={cols} rows={rows} height="fill" selectedId={lot.id} onRowClick={(r) => select(r.id)} /></div>
      </Panel>
      <Detail a={a} l={lot} />
    </div>
  );
}

function Detail({ a, l }: { a: Analytics; l: Lot }) {
  const P = PROD.get(l.prod)!;
  const G = a.GOLD[l.prod];
  const sum = lotSummary(a, l);
  const dg = lotDiag(a, l);
  const near = a.stops.filter((s) => s.source === 'MES' && s.m1 > l.m0 - 60 && s.m0 < l.m1 + 60);
  const { lanes, micro } = lotLanes(a, l);
  const cats = lanes[0].times.map(hm);
  const slotOf = (t: number) => cats[Math.max(0, Math.min(cats.length - 1, lanes[0].times.findIndex((x) => x > t) - 1))] ?? cats[cats.length - 1];
  const areas = micro.map((s) => ({ from: slotOf(s.t0), to: slotOf(s.t1) }));
  const level = l.running ? null : lotLevel(l);
  return (
    <div className="dm-stack">
      <Panel
        title={`${l.id} · ${P.name}`}
        caption={`${l.workOrder} · ${formatDateTime(l.t0)} ~ ${l.running ? '진행 중' : hm(l.t1)} (${fmt(l.dur / 60, 1)} h) · ${SHIFT_NAME[l.shift]}`}
        extra={level && <StatusBadge level={level} label={`불량률 ${fmt(l.defect, 2)}%`} />}
      >
        <EngineResult kind="로트 해석" target={l.id} conclusion={sum.text} confidence={sum.confidence || 0.5} evidence={dg.slice(0, 3).map((d) => [d.r.f.label, `${fmt(d.v, d.r.f.d)} ${d.r.f.unit} (${sgn(d.gap, d.r.f.d)})`] as [string, string])} />
        <div className="dm-sys">
          <div>
            <h3>MES <SourceTag s="작업 실적" /></h3>
            <dl>
              <dt>생산량</dt><dd>{fmt(l.kg / 1000, 2)} t · {fmt(l.kg / P.kgm)} m</dd>
              <dt>운전 시간</dt><dd>{fmt(l.runMin / 60, 2)} h</dd>
              <dt>평균 속도</dt><dd>{fmt(l.spd, 1)} m/min (기준 {P.speed})</dd>
              <dt>앞뒤 비가동</dt><dd>{near.length ? near.map((s) => s.reason).join(', ') : '없음'}</dd>
              <dt>원료 로트</dt><dd>{l.materialLot}</dd>
            </dl>
          </div>
          <div>
            <h3>QMS <SourceTag s="검사" /></h3>
            <dl>
              {(['pThk', 'pBub', 'pSurf', 'pWid'] as const).map((k, i) => (
                <Fragment key={k}><dt>{['두께 불량', '기포', '표면 흠', '폭 불량'][i]}</dt><dd>{l.running ? '검사 전' : `${fmt(l[k], 2)}%`}</dd></Fragment>
              ))}
              <dt>두께 편차(σ)</dt><dd>{l.running ? '검사 전' : `${fmt(l.thk, 1)} μm`}</dd>
              <dt>원료 수분(수입검사)</dt><dd>{fmt(l.moisture, 2)}%</dd>
            </dl>
          </div>
          <div>
            <h3>EMS <SourceTag s="전력" /></h3>
            <dl>
              <dt>전력량</dt><dd>{fmt(l.kwh)} kWh</dd>
              <dt>원단위</dt><dd>{fmt(l.sec)} kWh/t</dd>
              <dt>전력 비용 (시연용)</dt><dd>{krw(l.cost)}</dd>
              {COMP.slice(0, 3).map(([k, n]) => (
                <Fragment key={k}><dt>{n}</dt><dd>{fmt((l.kwhC[k] / l.kwh) * 100)}%</dd></Fragment>
              ))}
            </dl>
          </div>
          <div>
            <h3>Historian <SourceTag s="공정 신호 평균" /></h3>
            <dl>
              <dt>2번 롤 리턴 온도</dt><dd>{fmt(l.crRet, 1)} ℃</dd>
              <dt>냉각롤 온도</dt><dd>{fmt(l.coolT, 1)} ℃</dd>
              <dt>반바리 내부 온도</dt><dd>{fmt(l.bbT, 1)} ℃</dd>
              <dt>반바리 혼련 시간</dt><dd>{fmt(l.mixTime)} 초</dd>
              <dt>짧은 정지</dt><dd>{l.micro}회 · {l.microMin}분</dd>
            </dl>
          </div>
        </div>
      </Panel>
      <Panel title="같은 시간축 보기" caption="띠: 최적 범위(골든 로트) · 세로 음영: 짧은 정지(MES 미기록) · Historian 5분 평균, EMS 15분 평균">
        <div className="dm-lanes">
          {lanes.map((ln) => (
            <div className="dm-lane" key={ln.key}>
              <div className="dm-lane__label"><strong>{ln.label}</strong><span className="caption">{ln.src} · {ln.unit}</span></div>
              <Chart ariaLabel={ln.label} categories={cats} unit={ln.unit} fractionDigits={1} areas={areas} yBand={ln.band ? { from: ln.band[0], to: ln.band[1] } : undefined} series={[{ name: ln.label, data: ln.values, color: ln.color }]} />
            </div>
          ))}
        </div>
      </Panel>
      <Panel title="최적 조건 대비" caption={`골든 로트 ${a.GOLDEN.length}개 기준 (P10~P90, 제품 공통)`}>
        <table className="dm-table">
          <thead><tr><th>신호</th><th>원천</th><th className="n">이 로트</th><th className="n">최적 범위</th><th className="n">벗어난 정도</th><th>판정</th></tr></thead>
          <tbody>
            {G.rows.map((r) => {
              const v = l[r.f.id] as number;
              const gap = v < r.g10 ? v - r.g10 : v > r.g90 ? v - r.g90 : 0;
              return (
                <tr key={r.f.id}>
                  <td>{r.f.label}</td><td><SourceTag s={r.f.src} /></td>
                  <td className="n num">{fmt(v, r.f.d)} {r.f.unit}</td>
                  <td className="n num">{fmt(r.g10, r.f.d)} ~ {fmt(r.g90, r.f.d)}</td>
                  <td className="n num">{gap ? sgn(gap, r.f.d) : '—'}</td>
                  <td>{gap ? <StatusBadge level="warning" label="범위 밖" /> : <StatusBadge level="normal" label="범위 안" />}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Panel>
    </div>
  );
}
