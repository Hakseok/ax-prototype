// DMO-030 통합 현황 (P1 frame, exception: the KPIs come from the demo plant analytics, not the company metric catalog).
import { Link } from 'react-router-dom';
import { Chart } from '../../components/Chart';
import { KpiCard } from '../../components/KpiCard';
import { MoneyCard } from '../../components/MoneyCard';
import { Panel } from '../../components/Panel';
import { StatusBadge } from '../../components/StatusBadge';
import { terms } from '../../config';
import { ADOPT_D, fmt, krw, liveCheck, md, overviewKpis, productName, recStatus, sourceRows, type Analytics } from '../../data/demo/analytics';
import { sum } from '../../data/demo/stats';
import { recDecisionStore } from '../../data/demo/stores';
import { useLocalStore } from '../../data/localStore';
import { formatDateTime } from '../../data/time';
import { useShellLink } from '../../shell/links';
import { Callout, PERIOD_TEXT, SourceTag, WithAnalytics } from './common';
import type { DemoScreenProps } from './types';

export function Overview({ layout }: DemoScreenProps) {
  return layout(<WithAnalytics>{(a) => <Body a={a} />}</WithAnalytics>, { bodyMode: 'scroll' });
}

function Body({ a }: { a: Analytics }) {
  const link = useShellLink();
  const decisions = useLocalStore(recDecisionStore);
  const k = overviewKpis(a, decisions);
  const live = liveCheck(a);
  const cats = a.days.map((d) => md(d.t));
  const marker = [{ category: cats[ADOPT_D], label: '' }];
  const levelOf = (l: string) => (l === 'missing' ? null : (l as 'critical' | 'warning' | 'normal'));
  return (
    <div className="dm-page dm-page--fit">
      <div className="caption">
        최근 7일({k.period})과 그 전 7일 비교 · Historian·MES·QMS·EMS를 로트·시간·설비로 연결한 결과 · {PERIOD_TEXT}
      </div>
      <div className="dm-kpis">
        {k.kpis.map((x) =>
          x.unit === '원' ? (
            <MoneyCard key={x.id} label={x.label} amount={x.value} footnote={<>{x.change} · <SourceTag s={x.src} /></>} />
          ) : (
            <KpiCard key={x.id} label={x.label} value={x.value} unit={x.unit} fractionDigits={x.digits} footnote={<>{x.change} · <SourceTag s={x.src} /></>} />
          )
        )}
        <MoneyCard label="개선 기회(월 추정)" amount={k.opportunity} classes={[{ kind: '추정', amount: k.opportunity }]} footnote={<>미결 제안 {k.openCount}건 합계 · <Link to={link('DMO-090')}>근거</Link></>} />
      </div>
      <div className="dm-row dm-row--wide-left">
        <Panel title="일별 추이" caption={`세로선: 냉각롤 온도 조건 변경(${cats[ADOPT_D]})`}>
          <div className="dm-chart dm-chart--xs"><Chart ariaLabel="일별 불량률" categories={cats} unit="불량률 %" fractionDigits={2} markers={marker} symbols series={[{ name: '불량률', data: a.days.map((d) => d.defRate), color: 'color-series-1' }]} /></div>
          <div className="dm-chart dm-chart--xs"><Chart ariaLabel="일별 에너지 원단위" categories={cats} unit="원단위 kWh/t" markers={marker} symbols series={[{ name: '에너지 원단위', data: a.days.map((d) => d.sec), color: 'color-series-2' }]} /></div>
          <div className="dm-chart dm-chart--xs"><Chart ariaLabel="일별 OEE" categories={cats} unit="OEE %" fractionDigits={1} markers={marker} symbols series={[{ name: 'OEE', data: a.days.map((d) => d.oee * 100), color: 'color-series-3' }]} /></div>
        </Panel>
        <Panel title="개선 기회 상위" caption="월 효과(추정) · 천 원 · 시연용" extra={<Link to={link('DMO-090')}>개선 제안</Link>}>
          <table className="dm-table">
            <thead>
              <tr><th>구분</th><th>제안</th><th>신뢰도</th><th className="n">월 효과</th><th>상태</th></tr>
            </thead>
            <tbody>
              {a.recs.map((r) => (
                <tr key={r.id}>
                  <td className="dm-nowrap">{r.cat}</td>
                  <td>
                    <Link to={link('DMO-090', { rec: r.id })} title={r.src.join(' · ')}>{r.title}</Link>
                  </td>
                  <td>{r.conf}</td>
                  <td className="n num">{fmt(r.benefit / 1000)}</td>
                  <td className="dm-nowrap">{recStatus(r, decisions)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>
      <div className="dm-row dm-row--wide-right">
        <Panel title="지금 운전 조건 점검" caption={`${productName(live.product)} 최적 범위 대비 · 기준 ${formatDateTime(live.at)}`} extra={<SourceTag s="Historian 5분 평균" />}>
          <table className="dm-table">
            <thead><tr><th>신호</th><th className="n">현재</th><th className="n">최적 범위(골든 로트)</th><th>판정</th></tr></thead>
            <tbody>
              {live.rows.map((r) => (
                <tr key={r.f.id}>
                  <td title={r.f.tag}>{r.f.label}</td>
                  <td className="n num">{r.value == null ? <span className="no-data">{terms.noData}</span> : `${fmt(r.value, r.f.d)} ${r.f.unit}`}</td>
                  <td className="n num">{fmt(r.range[0], r.f.d)} ~ {fmt(r.range[1], r.f.d)}</td>
                  <td>{r.level === 'missing' ? <span className="no-data">{terms.noData}</span> : r.stopped ? <StatusBadge level="info" label="라인 정지" /> : <StatusBadge level={levelOf(r.level)!} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="caption">{live.stopNote ? `${live.stopNote}. ` : ''}30분 이상 정지가 예상되면 롤 가열 대기 모드를 검토합니다(R4).</div>
        </Panel>
        <Panel title="데이터 연결 상태" caption="네 시스템을 무엇으로 이어 붙였는지">
          <table className="dm-table">
            <thead><tr><th>시스템</th><th>이 분석에서 쓰는 데이터</th><th className="n">건수</th><th>연결 기준</th><th className="n">연결률</th></tr></thead>
            <tbody>
              {sourceRows(a).map((s) => (
                <tr key={s.id}><td><strong>{s.id}</strong></td><td>{s.use}</td><td className="n num">{s.count}</td><td>{s.key}</td><td className="n num">{fmt(s.rate * 100)}%</td></tr>
              ))}
            </tbody>
          </table>
          <Callout>
            짧은 정지 {fmt(sum(a.lots.map((l) => l.micro)))}회는 MES에 없고 Historian 속도 신호에서만 찾았습니다. 시스템 사이의 이런 빈틈을 찾는 것도 통합 분석의 효과입니다. 30일 불량 손실 {krw(a.ALL.loss)}.
          </Callout>
        </Panel>
      </div>
    </div>
  );
}
