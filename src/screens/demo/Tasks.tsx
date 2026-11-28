// DMO-100 개선 과제 (P6 step frame, exception: a guided seven-step process with a guide panel, practice
// quiz, analysis log and an A3 report built from the decisions — beyond the P6 form template).
import { Fragment } from 'react';
import { App, Button, Popconfirm, Radio, Steps, Tag } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import { Link, useSearchParams } from 'react-router-dom';
import { DataGrid, type GridColumn } from '../../components/DataGrid';
import { Panel } from '../../components/Panel';
import { StatusBadge } from '../../components/StatusBadge';
import { button, terms } from '../../config';
import { ENGINE, T0, T_END, fmt, md, type Analytics } from '../../data/demo/analytics';
import { demoTaskStore, stamp, type Task, type TaskType } from '../../data/demo/stores';
import { PROCS, goNext, goals, newTask, prepared, recommend, reportSections, setDecision, stepState } from '../../data/demo/tasks';
import { useLocalStore } from '../../data/localStore';
import { DAY } from '../../data/time';
import { saveFile } from '../../report/save';
import { useApp } from '../../shell/AppContext';
import { useShellLink } from '../../shell/links';
import { Callout, PERIOD_TEXT, WithAnalytics } from './common';
import { STEP_BODIES } from './TaskSteps';
import type { DemoScreenProps } from './types';

export function Tasks({ layout }: DemoScreenProps) {
  return <WithAnalytics>{(a) => <Body a={a} layout={layout} />}</WithAnalytics>;
}

const save = (t: Task) => demoTaskStore.set((prev) => prev.map((x) => (x.id === t.id ? { ...t, updated: stamp() } : x)));

function Body({ a, layout }: { a: Analytics; layout: DemoScreenProps['layout'] }) {
  const [params, setParams] = useSearchParams();
  const tasks = useLocalStore(demoTaskStore);
  const t = tasks.find((x) => x.id === params.get('task'));
  const go = (next: Record<string, string | null>) =>
    setParams((p) => {
      const n = new URLSearchParams(p);
      for (const [k, v] of Object.entries(next)) {
        if (v === null) n.delete(k);
        else n.set(k, v);
      }
      return n;
    });
  if (t && params.get('view') === 'report') return <Report a={a} t={t} layout={layout} go={go} />;
  if (t) return <TaskView a={a} t={t} layout={layout} go={go} />;
  return <Home a={a} tasks={tasks} layout={layout} go={go} />;
}

type Go = (next: Record<string, string | null>) => void;

function Home({ a, tasks, layout, go }: { a: Analytics; tasks: Task[]; layout: DemoScreenProps['layout']; go: Go }) {
  const app = useApp();
  const link = useShellLink();
  const create = (type: TaskType, practice = false) => {
    const t = newTask(a, tasks, type, { practice, title: practice ? '연습: 불량 원인 찾기' : undefined, by: app.user.name, at: stamp() });
    demoTaskStore.set((prev) => [t, ...prev]);
    go({ task: t.id, view: null });
  };
  const cols: GridColumn[] = [
    { field: 'title', label: '과제', flex: 2.2, renderer: (v, r) => <span>{String(v)} {r.practice ? <Tag bordered>연습</Tag> : null}</span> },
    { field: 'frame', label: '과정', flex: 1.4 },
    { field: 'progress', label: '진행', flex: 0.8 },
    { field: 'owner', label: '담당', flex: 0.8 },
    { field: 'updated', label: '최근 수정', flex: 1 },
    {
      field: 'id', label: '', flex: 1.2,
      renderer: (v) => (
        <span className="dm-inline">
          <Link to={link('DMO-100', { task: String(v), view: 'report' })} onClick={(e) => e.stopPropagation()}>보고서</Link>
          <Popconfirm title="이 과제를 삭제할까요?" okText={button('삭제')} cancelText={button('취소')} onConfirm={() => demoTaskStore.set((prev) => prev.filter((x) => x.id !== v))}>
            <Button size="small" danger onClick={(e) => e.stopPropagation()}>{button('삭제')}</Button>
          </Popconfirm>
        </span>
      )
    }
  ];
  const rows = tasks.map((t) => ({ id: t.id, title: t.title, practice: t.practice, frame: PROCS[t.type].frame, progress: t.finished ? '완료' : `${t.step + 1}단계 · ${PROCS[t.type].steps[t.step].title}`, owner: String(t.data.owner ?? '') || '—', updated: t.updated }));
  return layout(
    <div className="dm-page">
      <div className="caption">무엇을 하고 싶은지 고르면 단계마다 할 일과 판단 기준을 안내합니다. 결정이 쌓여 개선 보고서가 됩니다 · {PERIOD_TEXT}</div>
      <div className="dm-goals">
        {goals(a).map((g) => (
          <Panel key={g.type} title={g.name} className="dm-goal">
            <div className="dm-goal__value num">{g.value}</div>
            <div className="caption">{g.steps}</div>
            <div className="caption">{g.hint} · {terms.badges.demoOnly}</div>
            <span className="dm-inline"><Button onClick={() => create(g.type)}>{button('신규')}</Button></span>
          </Panel>
        ))}
        <Panel title="연습 과제" className="dm-goal">
          <div className="dm-goal__value">불량 원인 찾기</div>
          <div className="caption">가상 데이터에 심어 둔 문제를 연습 문제와 피드백으로 풀어 봅니다. 단계마다 문제에 답해야 다음으로 넘어갑니다.</div>
          <span className="dm-inline"><Button onClick={() => create('quality', true)}>{button('신규')}</Button></span>
        </Panel>
      </div>
      <Panel title="이렇게 진행합니다">
        <div className="dm-kpis dm-kpis--4">
          {[['① 목적 고르기', '불량·조건·에너지 중 지금 풀 문제를 고릅니다. 카드의 금액이 지금 걸려 있는 돈입니다(시연용).'], ['② 단계마다 안내 읽기', '왼쪽에 이 단계의 질문, 보는 법, 판단 기준, 흔한 실수가 나옵니다.'], ['③ 결정하기', '분석 엔진이 추천값을 미리 골라 둡니다. 바꿔도 되고, 판단 기준을 채워야 다음으로 넘어갑니다.'], ['④ 보고서 받기', '단계별 결정과 근거가 분석 노트로 쌓여 한 장짜리 개선 보고서(PDF)가 됩니다.']].map(([h, p]) => (
            <div key={h} className="dm-stack"><strong>{h}</strong><span className="caption">{p}</span></div>
          ))}
        </div>
      </Panel>
      <Panel title="과제 목록" caption={`${tasks.length}개 · 처리 기록으로 저장(DB 모드는 데이터베이스)`}>
        <DataGrid ariaLabel="과제 목록" columns={cols} rows={rows} onRowClick={(r) => go({ task: r.id, view: null })} emptyText="아직 과제가 없습니다. 위에서 목적을 고르거나 개선 제안 화면에서 과제를 만드세요." />
      </Panel>
    </div>
  );
}

function TaskView({ a, t: stored, layout, go }: { a: Analytics; t: Task; layout: DemoScreenProps['layout']; go: Go }) {
  const link = useShellLink();
  const t = prepared(a, stored);
  const P = PROCS[t.type];
  const { S, err, qz, needQuiz } = stepState(a, t);
  const reach = Math.max(t.step, ...t.done.map((x) => x + 1));
  const last = t.step === P.steps.length - 1;
  const Body = STEP_BODIES[t.type][t.step];
  const set = (key: string, value: unknown) => save(setDecision(t, key, value));
  const qa = t.quiz[t.step];
  const next = () => {
    const n = goNext(a, t);
    save(n);
    if (n.finished && last) go({ view: 'report' });
  };
  return layout(
    <div className="dm-page">
      <div className="dm-inline">
        <strong>{t.title}</strong>
        {t.practice && <StatusBadge level="info" label="연습 과제" />}
        <span className="caption">{P.frame} · {t.id}{t.finished ? ' · 완료' : ''}{t.from ? ` · ${t.from}에서 시작` : ''}</span>
        <span className="toolbar__spacer" />
        <Link to={link('DMO-100')}>과제 목록</Link>
        <Link to={link('DMO-100', { task: t.id, view: 'report' })}>개선 보고서</Link>
      </div>
      <Panel>
        <Steps size="small" current={t.step} onChange={(i) => i <= reach && save({ ...t, step: i })} items={P.steps.map((s, i) => ({ title: s.title, status: i === t.step ? 'process' : t.done.includes(i) ? 'finish' : 'wait', disabled: i > reach }))} />
      </Panel>
      <div className="dm-steps-layout">
        <Panel className="dm-guide" title={`${t.step + 1}단계 · 이 단계의 질문`}>
          <div className="dm-question">{S.q}</div>
          <dl>
            <dt>보는 법</dt><dd>{S.how}</dd>
            <dt>판단 기준</dt><dd>{S.crit}</dd>
            <dt>흔한 실수</dt><dd>{S.pit}</dd>
          </dl>
          {qz && (
            <div className="dm-quiz">
              <strong>연습 문제</strong>
              <div>{qz.q}</div>
              <Radio.Group value={qa} disabled={qa != null} onChange={(e) => save({ ...t, quiz: { ...t.quiz, [t.step]: Number(e.target.value) } })} options={qz.opts.map((o, i) => ({ value: i, label: o }))} />
              {qa != null && <Callout>{qa === qz.ans ? '맞았습니다. ' : `정답은 "${qz.opts[qz.ans]}"입니다. `}{qz.why}</Callout>}
            </div>
          )}
          <div className="dm-stack">
            <strong>분석 노트 <span className="caption">단계마다 결정이 쌓여 보고서가 됩니다</span></strong>
            {t.step === 0 ? <span className="caption">첫 단계를 마치면 결정이 여기에 쌓입니다.</span> : P.steps.slice(0, t.step).map((s, i) => (t.done.includes(i) ? <div key={s.title} className="dm-note"><strong>{i + 1}. {s.title}</strong>{'\n'}{s.note(a, t)}</div> : null))}
          </div>
        </Panel>
        <Panel>
          <div className="dm-stack"><Body a={a} t={t} set={set} /></div>
          <div className="dm-foot">
            <span className="dm-foot__msg">{err ? <StatusBadge level="warning" label={err} /> : needQuiz ? <StatusBadge level="info" label="왼쪽 연습 문제에 먼저 답하세요" /> : <span className="caption">다음 단계로 갈 수 있습니다</span>}</span>
            <Button disabled={!t.step} onClick={() => save({ ...t, step: t.step - 1 })}>{button('이전')}</Button>
            <Button onClick={() => save(recommend(a, t))}>{button('추천값 적용')}</Button>
            <Button type="primary" disabled={!!err || needQuiz} onClick={next}>{last ? button('완료') : `${button('다음')}: ${P.steps[t.step + 1].title}`}</Button>
          </div>
        </Panel>
      </div>
    </div>
  );
}

function Report({ a, t, layout }: { a: Analytics; t: Task; layout: DemoScreenProps['layout']; go: Go }) {
  const { message } = App.useApp();
  const link = useShellLink();
  const P = PROCS[t.type];
  const sections = reportSections(a, t);
  const basis = `데이터: Historian·MES·QMS·EMS ${md(T0)}~${md(T_END - DAY)}(30일), 로트 ${a.lots.length}개. ${ENGINE}.\n통계적 관련성은 원인을 확정하지 않으며, 원인 채택과 범위 확정은 담당자가 현장 확인 후 결정했습니다. 금액은 시연용 가상 단가입니다.`;
  const meta: [string, string][] = [['담당', String(t.data.owner ?? '') || '—'], ['시작', t.created], ['진행', `${t.done.length}/${P.steps.length}단계${t.finished ? ' · 완료' : ''}`], ['구분', `${terms.badges.demoOnly} · ${terms.badges.virtualData}`]];
  const exportPdf = async () => {
    try {
      const { buildTaskPdf } = await import('../../report/taskPdf');
      const blob = await buildTaskPdf({ title: t.title, frame: `${P.frame} · ${t.id}${t.practice ? ' · 연습 과제' : ''}`, meta, sections, basis });
      const r = await saveFile(`DMO-100_개선보고서_${t.id}.pdf`, blob);
      if (r !== 'saved') message.info('파일 저장을 진행하지 않았습니다.');
    } catch (e) {
      message.error(`PDF를 만들지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  return layout(
    <div className="dm-page">
      <div className="dm-inline">
        <span className="caption">분석 노트로 자동 작성한 한 장짜리 개선 보고서(A3) · PDF는 화면과 같은 문장입니다</span>
        <span className="toolbar__spacer" />
        <Link to={link('DMO-100', { task: t.id })}>과제로 돌아가기</Link>
        <Link to={link('DMO-100')}>과제 목록</Link>
        <Button type="primary" icon={<DownloadOutlined />} onClick={exportPdf}>{button('내보내기')}</Button>
      </div>
      <article className="dm-a3">
        <div className="dm-a3__head">
          <div><div className="muted">{P.frame} · {t.id}{t.practice ? ' · 연습 과제' : ''}</div><h1>{t.title}</h1></div>
          <span className="toolbar__spacer" />
          <dl className="dm-a3__meta">{meta.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}</dl>
        </div>
        <div className="dm-a3__grid">
          {sections.map((s) => (
            <section key={s.title}><h3>{s.title}</h3><p className={s.done ? '' : 'muted'}>{s.text}</p></section>
          ))}
          <section><h3>근거와 한계</h3><p>{basis}</p></section>
        </div>
        <div className="caption muted">근거 화면: <Link to={link('DMO-050')}>품질 요인 분석</Link> · <Link to={link('DMO-060')}>최적 운전 조건</Link> · <Link to={link('DMO-070')}>에너지 분석</Link> · 분석 기간 로트 {fmt(a.lots.length)}개</div>
      </article>
    </div>
  );
}
