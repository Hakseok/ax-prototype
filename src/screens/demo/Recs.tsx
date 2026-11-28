// DMO-090 개선 제안 (P9 frame, exception: the items are the analysis engine's recommendations R1–R8
// of the demo plant with their own evidence and judgement, not the company AX ledger).
import { Button, Segmented } from 'antd';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Chart } from '../../components/Chart';
import { EffectMark } from '../../components/EffectMark';
import { MoneyCard } from '../../components/MoneyCard';
import { KpiCard } from '../../components/KpiCard';
import { Panel } from '../../components/Panel';
import { button, terms } from '../../config';
import { ENGINE, REC_STEPS, dailyKwhPerBatch, fmt, krw, md, openRecs, recStatus, type Analytics, type Recommendation } from '../../data/demo/analytics';
import { sum } from '../../data/demo/stats';
import { demoTaskStore, recDecisionStore, stamp } from '../../data/demo/stores';
import { REC_TASK, newTask } from '../../data/demo/tasks';
import { useLocalStore } from '../../data/localStore';
import { menu } from '../../config';
import { useApp } from '../../shell/AppContext';
import { useShellLink } from '../../shell/links';
import { EngineResult, PERIOD_TEXT, SourceTag, WithAnalytics } from './common';
import type { DemoScreenProps } from './types';

const CATS = ['전체', '품질', '효율', '에너지', '설비'];
const screenName = (id: string) => menu.screens.find((s) => s.id === id)?.name ?? id;

export function Recs({ layout }: DemoScreenProps) {
  return layout(<WithAnalytics>{(a) => <Body a={a} />}</WithAnalytics>);
}

function Body({ a }: { a: Analytics }) {
  const [params, setParams] = useSearchParams();
  const link = useShellLink();
  const decisions = useLocalStore(recDecisionStore);
  const cat = CATS.includes(params.get('cat') ?? '') ? params.get('cat')! : '전체';
  const list = a.recs.filter((r) => cat === '전체' || r.cat === cat);
  const sel = a.recs.find((r) => r.id === params.get('rec')) ?? list[0] ?? a.recs[0];
  const open = openRecs(a.recs, decisions);
  const verified = a.recs.filter((r) => recStatus(r, decisions) === '효과 확인');
  const setP = (k: string, v: string) =>
    setParams((p) => {
      const n = new URLSearchParams(p);
      n.set(k, v);
      return n;
    }, { replace: true });
  const openEst = open.filter((r) => r.effect !== '잠재');
  const openPot = open.filter((r) => r.effect === '잠재');
  return (
    <div className="dm-page">
      <div className="caption">분석 결과를 근거·신뢰도·예상 효과와 함께 제안합니다. 사람이 채택·보류·기각하고, 채택한 제안은 적용 후 효과를 다시 잽니다 · {ENGINE} · {PERIOD_TEXT}</div>
      <div className="dm-kpis dm-kpis--4">
        <KpiCard label="미결 제안" value={open.length} unit="건" footnote="신규·채택·보류 (기각·효과 확인 제외)" />
        <MoneyCard label="미결 제안 월 효과" amount={sum(openEst.map((r) => r.benefit))} classes={[{ kind: '추정', amount: sum(openEst.map((r) => r.benefit)) }]} excluded={openPot.length ? [{ kind: '잠재', amount: sum(openPot.map((r) => r.benefit)) }] : undefined} footnote="가정이 들어간 상한 추정" />
        <KpiCard label="효과 확인 중" value={verified.length} unit="건" footnote="적용 전후 비교" />
        <MoneyCard label="확인된 월 효과" amount={sum(verified.map((r) => r.benefit))} classes={[{ kind: '확정', amount: sum(verified.map((r) => r.benefit)) }]} footnote="적용 후 실측 기준" />
      </div>
      <div className="dm-row dm-row--side dm-row--stretch">
        <Panel title="제안 목록" caption="월 효과 큰 순 · 천 원 · 시연용" extra={<Segmented size="small" value={cat} onChange={(v) => setP('cat', String(v))} options={CATS.map((c) => ({ value: c, label: `${c} ${c === '전체' ? a.recs.length : a.recs.filter((r) => r.cat === c).length}` }))} />}>
          <div className="dm-rec-list">
            {list.map((r) => (
              <button type="button" key={r.id} className={`dm-rec-item${r.id === sel.id ? ' is-sel' : ''}`} onClick={() => setP('rec', r.id)}>
                <span><strong>{r.id}</strong> <SourceTag s={r.cat} />{r.title}</span>
                <span className="num">{fmt(r.benefit / 1000)}</span>
                <span className="caption">{r.src.join(' · ')} · 신뢰도 {r.conf}</span>
                <span className="caption"><EffectMark kind={r.effect} /> · {recStatus(r, decisions)}</span>
              </button>
            ))}
          </div>
        </Panel>
        <Evidence a={a} r={sel} status={recStatus(sel, decisions)} linkTo={link(sel.link.to, sel.link.params)} />
      </div>
    </div>
  );
}

function Evidence({ a, r, status, linkTo }: { a: Analytics; r: Recommendation; status: string; linkTo: string }) {
  const app = useApp();
  const navigate = useNavigate();
  const link = useShellLink();
  const tasks = useLocalStore(demoTaskStore);
  const steps = status === '기각' || status === '보류' ? [status] : REC_STEPS;
  const startTask = () => {
    const m = REC_TASK[r.id];
    const t = newTask(a, tasks, m.type, { ...m, title: `${r.id} 검토: ${r.title.slice(0, 28)}…`, from: r.id, by: app.user.name, at: stamp() });
    demoTaskStore.set((prev) => [t, ...prev]);
    navigate(link('DMO-100', { task: t.id }));
  };
  const cats = a.days.map((d) => md(d.t));
  return (
    <Panel title={`${r.id} · ${r.title}`} caption={`${r.cat} · ${r.src.join(' · ')}`}>
      <EngineResult kind="개선 제안" target={r.title} conclusion={r.finding} confidence={r.confidence} evidence={r.ev} decisionKey={r.id} store={recDecisionStore}>
        <div className="dm-flow" aria-label="진행 단계">
          {steps.map((s, i) => (
            <span key={s} className={s === status ? 'is-on' : ''}>{i > 0 && '› '}{s}</span>
          ))}
        </div>
      </EngineResult>
      {r.mv && (
        <div className="dm-chart dm-chart--s">
          <Chart ariaLabel="적용 전후 표면 흠" categories={['적용 전 14일', '적용 후']} unit="표면 흠 %" fractionDigits={2} series={[{ name: '표면 흠', data: [r.mv.sb, r.mv.sa], kind: 'bar', color: 'color-series-1' }]} />
        </div>
      )}
      {r.trend && (
        <div className="dm-chart dm-chart--s">
          <Chart ariaLabel="배치당 전력 일평균" categories={cats} unit="배치당 전력 kWh (일평균)" fractionDigits={2} symbols series={[{ name: '배치당 전력', data: dailyKwhPerBatch(a), color: 'color-series-1' }]} />
        </div>
      )}
      <table className="dm-table">
        <tbody>
          <tr><th style={{ width: '22%' }}>예상 효과 (월, {terms.badges.demoOnly})</th><td><strong className="num">{krw(r.benefit)}</strong> <EffectMark kind={r.effect} /></td></tr>
          <tr><th>계산식과 가정</th><td>{r.bnote}</td></tr>
          <tr><th>권장 조치</th><td>{r.action}</td></tr>
          <tr><th>근거 화면</th><td><Link to={linkTo}>{screenName(r.link.to)}에서 보기</Link></td></tr>
          {REC_TASK[r.id] && (
            <tr>
              <th>개선 과제로 검토</th>
              <td className="dm-inline">
                <span className="caption">원인 확인 단계부터 시작하는 개선 과제를 만듭니다.</span>
                <Button onClick={startTask}>{button('신규')}</Button>
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </Panel>
  );
}
