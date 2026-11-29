// DMO-120 AI 선제 조사 (P5 frame, exception: the items are reports the virtual engine computes from
// the demo plant data — tool calls, hypotheses, impact, actions — not company work records).
// Detections and reports come from src/data/demo/investigate.ts; people adopt or reject them.
import { useState } from 'react';
import { Alert as Notice, Button, Checkbox, Segmented, Select, Skeleton, Tag } from 'antd';
import { Link, useSearchParams } from 'react-router-dom';
import { Chart } from '../../components/Chart';
import { EffectMark } from '../../components/EffectMark';
import { KpiCard } from '../../components/KpiCard';
import { MoneyCard } from '../../components/MoneyCard';
import { Panel } from '../../components/Panel';
import { StatusBadge } from '../../components/StatusBadge';
import { confidenceLabel } from '../../components/AiResultCard';
import { button, menu, terms } from '../../config';
import { krw } from '../../data/demo/analytics';
import { AREAS, INV_ENGINE, REJECT_REASONS, briefTotals, invAt, invStatus, investigate, loadDemoContext, type AreaKey, type InvDecision, type Investigation } from '../../data/demo/investigate';
import { invDecisionStore, stamp } from '../../data/demo/stores';
import { useLocalStore } from '../../data/localStore';
import { NOW, formatDateTime } from '../../data/time';
import { useAsync } from '../../patterns/common/useAsync';
import { useApp } from '../../shell/AppContext';
import { useShellLink } from '../../shell/links';
import { SysBadge } from './SysBadge';
import type { DemoScreenProps } from './types';
import '../../components/AiResultCard.css';
import './stage4.css';

const screenName = (id: string) => menu.screens.find((s) => s.id === id)?.name ?? id;

export function Investigate({ layout }: DemoScreenProps) {
  const { value, error } = useAsync(async () => investigate(await loadDemoContext()), 'inv');
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'flow' ? 'flow' : 'inbox';
  const setP = (k: string, v: string | null) =>
    setParams((p) => {
      const n = new URLSearchParams(p);
      if (v === null) n.delete(k);
      else n.set(k, v);
      return n;
    }, { replace: true });
  const toolbar = (
    <Segmented value={tab} onChange={(v) => setP('tab', String(v))} options={[{ value: 'flow', label: '업무 영역별 시나리오' }, { value: 'inbox', label: '알림 수신함' }]} />
  );
  if (error) return layout(<Notice type="error" showIcon message="시연 공장 데이터를 읽지 못했습니다" description={error} />);
  if (!value) return layout(<Skeleton active paragraph={{ rows: 12 }} />, { toolbar });
  return layout(tab === 'flow' ? <Flow list={value} open={(id) => setParams({ ...Object.fromEntries(params), tab: 'inbox', inv: id })} /> : <Inbox list={value} sel={params.get('inv')} setP={setP} />, { toolbar });
}

// ---------- flow (업무 영역별 시나리오) ----------

const FLOW = [
  ['자동', '1. 감지', '규칙·예측이 알림을 냄'],
  ['AI', '2. 조사 계획', '알림 종류별 조사 순서 선택'],
  ['AI', '3. 데이터 조회', '도구 호출, 근거 수집'],
  ['AI', '4. 가설 검증', '유력·가능·배제와 근거'],
  ['AI', '5. 보고서', '영향, 권장 조치, 확인 못 한 것'],
  ['사람', '6. 결정', '채택·기각, 담당 지정'],
  ['자동', '7. 학습', '결정과 사유를 다음 조사에 반영']
];
const SCENARIOS: { area: AreaKey; trigger: string; ai: string; human: string; data: string[]; effect: string }[] = [
  { area: 'quality', trigger: '공정 값 편차·계량 이탈', ai: '같은 설비 반대편·다른 계량기와 비교 → 정지·설정 변경 배제 → 과거 30일 이력 → 불량 요인 관계', human: '재가동 전 확인, 검사 강화', data: ['Historian', 'MES', 'QMS'], effect: '불량 로트 출하 전 차단 (가정)' },
  { area: 'prod', trigger: '원료 재고 부족', ai: '소비 추세 → 투입량 정상 여부 → 소진 시각 예측', human: '보충 요청, 배합 계획 조정', data: ['Historian'], effect: '배합 중단 예방 (가정)' },
  { area: 'maint', trigger: '비계획 라인 정지 30분 이상', ai: '정지 사유·속도·온도 대조 → 같은 사유 과거 정지 → 손실·재가동 시각 추정', human: '정비 착수, 가열 유지 여부', data: ['MES', 'Historian', 'EMS'], effect: '정지 손실 조기 파악 (가정)' },
  { area: 'energy', trigger: '재가동 피크 예측', ai: '과거 재가동 직후 수요 → 재가동 외 최대와 비교 → 대안(반바리 지연) 계산', human: '재가동 순서 승인', data: ['EMS', 'MES'], effect: '기본요금 상승 회피 (가정)' },
  { area: 'data', trigger: '수집 중단 (미수신)', ai: '끊긴 시각 → 같은 라인 다른 태그 → 정지와의 시차 → 이 태그를 쓰는 분석', human: '계장 점검, 분석에 미수신 표시', data: ['Historian', 'MES'], effect: '분석·AI 결과 신뢰 유지' },
  { area: 'mgmt', trigger: '수신함 요약 (상단 카드)', ai: '조사 결과를 손실 추정·결정 마감 순으로 정리', human: '오늘 결정할 것 승인', data: ['Historian', 'MES', 'QMS', 'EMS'], effect: '회의 준비 시간 절감 (가정)' }
];
const GUARDS = [
  ['AI는 조치를 실행하지 않습니다', '설정값 변경, 설비 조작, 출하 보류는 모두 사람이 승인합니다.'],
  ['가설마다 근거와 반대 근거', '배제한 가설도 이유와 함께 보여 줘 사람이 판단을 검토할 수 있습니다.'],
  ['확인하지 못한 것을 밝힘', '데이터가 없어 확인 못 한 부분과 신뢰도를 보고서에 적습니다.'],
  ['결정이 다음 조사를 바꿈', '채택·기각과 사유는 처리 기록으로 남아 같은 종류 알림의 조사 순서를 고칠 근거가 됩니다.']
];

function Flow({ list, open }: { list: Investigation[]; open: (id: string) => void }) {
  return (
    <div className="dm-page">
      <div className="caption">알림이 나는 순간 AI가 Historian·MES·QMS·EMS를 조회해 원인 가설을 검증하고, 영향과 권장 조치를 담은 보고서를 알림에 붙여 둡니다. 사람은 보고서를 보고 결정합니다 · {INV_ENGINE.label}</div>
      <div className="s4-flow" aria-label="조사 흐름">
        {FLOW.map(([who, t, d]) => (
          <div key={t} className="s4-flow__step">
            <span className={`s4-who s4-who--${who === 'AI' ? 'ai' : who === '사람' ? 'human' : 'auto'}`}>{who}</span>
            <strong>{t}</strong>
            <span className="caption">{d}</span>
          </div>
        ))}
      </div>
      <Panel title="업무 영역별 시나리오" caption="행의 보고서 보기로 지금 데이터에서 계산한 예시 보고서를 엽니다">
        <table className="dm-table">
          <thead>
            <tr><th>업무 영역</th><th>알림 (트리거)</th><th>AI가 먼저 하는 조사</th><th>사람이 결정할 것</th><th>쓰는 데이터</th><th>기대 효과</th><th>예시</th></tr>
          </thead>
          <tbody>
            {SCENARIOS.map((s) => {
              const ex = list.find((x) => x.area === s.area) ?? (s.area === 'mgmt' ? list[0] : undefined);
              return (
                <tr key={s.area}>
                  <td><strong>{AREAS[s.area].name}</strong><div className="caption">{AREAS[s.area].user}</div></td>
                  <td>{s.trigger}</td>
                  <td>{s.ai}</td>
                  <td>{s.human}</td>
                  <td>{s.data.map((d) => <SysBadge key={d} sys={d} />)}</td>
                  <td>{s.effect}</td>
                  <td>{ex ? <a href="#" onClick={(e) => { e.preventDefault(); open(ex.id); }}>{s.area === 'mgmt' ? '수신함 보기' : '보고서 보기'}</a> : <span className="caption">지금 감지 없음</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Panel>
      <div className="s4-guards">
        {GUARDS.map(([t, d]) => (
          <div key={t} className="s4-guard"><strong>{t}</strong><span className="caption">{d}</span></div>
        ))}
      </div>
      <div className="caption">조사 결과는 가상 데이터에서 {terms.badges.virtualEngine}이 규칙·통계로 계산한 것입니다. 실제 구성에서는 사내 서버의 언어 모델이 알림 종류별 조사 절차에 따라 같은 도구를 호출하는 것을 가정합니다. 금액은 모두 {terms.badges.demoOnly}입니다.</div>
    </div>
  );
}

// ---------- inbox ----------

const AREA_FILTER = ['all', 'quality', 'prod', 'maint', 'energy', 'data'] as const;
const STATUS_FILTER = ['전체', '결정 대기', '채택', '기각'];

function Inbox({ list, sel, setP }: { list: Investigation[]; sel: string | null; setP: (k: string, v: string | null) => void }) {
  const decisions = useLocalStore(invDecisionStore);
  const [params] = useSearchParams();
  const area = (AREA_FILTER as readonly string[]).includes(params.get('area') ?? '') ? params.get('area')! : 'all';
  const st = STATUS_FILTER.includes(params.get('st') ?? '') ? params.get('st')! : '전체';
  const shown = list.filter((x) => (area === 'all' || x.area === area) && (st === '전체' || invStatus(x.id, decisions) === st));
  const cur = list.find((x) => x.id === sel) ?? shown[0] ?? list[0];
  const t = briefTotals(list, decisions);
  return (
    <div className="dm-page">
      <div className="dm-kpis dm-kpis--4">
        <KpiCard label="조사 완료 알림" value={t.count} unit="건" footnote={`기준 ${formatDateTime(NOW)} · 감지 즉시 조사`} />
        <KpiCard label="결정 대기" value={t.waiting} unit="건" footnote="채택·기각 전" />
        <MoneyCard label="손실·비용 추정" amount={t.estimate} unit="thousand" classes={[{ kind: '추정', amount: t.estimate }]} excluded={t.potential ? [{ kind: '잠재', amount: t.potential }] : undefined} footnote="정지 손실(추정) · 피크 기본요금(잠재, 합계 제외)" />
        <KpiCard label="AI 데이터 조회" value={t.calls} unit="회" footnote="보고서 전체 도구 호출" />
      </div>
      <div className="dm-row dm-row--side dm-row--stretch">
        <Panel
          title="알림 수신함"
          caption={`${shown.length}건 · 심각도·최신순`}
          extra={<Select size="small" value={st} onChange={(v) => setP('st', v === '전체' ? null : v)} options={STATUS_FILTER.map((s) => ({ value: s, label: s }))} aria-label="처리 상태" />}
        >
          <Segmented size="small" block value={area} onChange={(v) => setP('area', v === 'all' ? null : String(v))} options={AREA_FILTER.map((k) => ({ value: k, label: k === 'all' ? '전체' : AREAS[k].name }))} />
          <div className="dm-rec-list s4-list">
            {shown.map((x) => (
              <button type="button" key={x.id} className={`dm-rec-item${x.id === cur.id ? ' is-sel' : ''}`} onClick={() => setP('inv', x.id)}>
                <span className="s4-item-head"><span className="dm-src">{AREAS[x.area].name}</span><span className="caption num">{invAt(x.at)}</span></span>
                <strong className="s4-item-title">{x.title}</strong>
                <span className="s4-item-head"><StatusBadge level={x.level} /><span className="caption">{invStatus(x.id, decisions)} · {x.owner}</span></span>
              </button>
            ))}
            {!shown.length && <div className="caption">조건에 맞는 알림이 없습니다.</div>}
          </div>
        </Panel>
        <Report key={cur.id} r={cur} d={decisions[cur.id]} />
      </div>
    </div>
  );
}

const VERDICT_CLASS: Record<string, string> = { 유력: 's4-verdict--likely', 가능: 's4-verdict--possible', 배제: 's4-verdict--ruled' };

function Report({ r, d }: { r: Investigation; d?: InvDecision }) {
  const app = useApp();
  const link = useShellLink();
  const [checks, setChecks] = useState<boolean[]>(() => r.actions.map(() => true));
  const [reason, setReason] = useState<string | null>(null);
  const pct = Math.round(r.confidence * 100);
  const decide = (status: InvDecision['status']) =>
    invDecisionStore.set((prev) => ({ ...prev, [r.id]: { status, actions: status === '채택' ? checks.flatMap((c, i) => (c ? [i] : [])) : [], reason: status === '기각' ? reason ?? '' : '', by: app.user.name, at: stamp() } }));
  const undo = () =>
    invDecisionStore.set((prev) => {
      const n = { ...prev };
      delete n[r.id];
      return n;
    });
  const picked = checks.filter(Boolean).length;
  return (
    <div className="dm-stack s4-report">
      <Panel>
        <div className="s4-rep-head">
          <div className="s4-rep-title">
            <span className="caption">{AREAS[r.area].name} · {r.id} · 감지 <span className="num">{invAt(r.at)}</span></span>
            <h2 className="s4-h">{r.title}</h2>
            <div className="s4-meta caption">
              <span>감지 규칙: {r.rule}</span>
              <span>담당: {r.owner}</span>
              <span>결정 마감: {r.due}</span>
            </div>
          </div>
          <div className="s4-rep-state">
            <StatusBadge level={r.level} />
            <Tag bordered>{d ? d.status : '결정 대기'}</Tag>
          </div>
        </div>
        <div className="s4-eqs" aria-label="관련 설비">
          {r.equipment.map((e) => (
            <Link key={e.name} to={link('DMO-010', { area: e.area, eq: e.eq })} className={`s4-eq s4-eq--${e.cond === '미수신' ? 'missing' : e.cond === '이상' ? 'bad' : e.cond === '의심' ? 'sus' : 'ok'}`}>
              {e.name} <span className="caption">{e.cond}</span>
            </Link>
          ))}
        </div>
      </Panel>
      <div className="dm-row">
        <Panel title="AI 조사 과정" caption={`도구 ${r.tools.length}회 호출 · ${INV_ENGINE.label}`}>
          <ol className="s4-tools">
            {r.tools.map((t, i) => (
              <li key={i}>
                <div><SysBadge sys={t.sys} /><code className="s4-fn">{t.fn}</code> <span className="caption">({t.args})</span></div>
                <div className="s4-out">→ {t.out}</div>
              </li>
            ))}
          </ol>
        </Panel>
        <Panel title="조사 결론">
          <article className="ai-card s4-card" aria-label="조사 결론">
            <ul className="s4-sum">
              {r.summary.map((s) => <li key={s}>{s}</li>)}
            </ul>
            <div className="ai-card__confidence">
              <span className="caption">신뢰도</span>
              <span className="ai-card__meter" role="img" aria-label={`신뢰도 ${pct}%`}>
                <span className="ai-card__meter-fill" style={{ width: `${pct}%` }} />
              </span>
              <strong>{confidenceLabel(r.confidence)}</strong> <span className="num caption">{pct} %</span>
            </div>
            <div className="caption">{r.confNote} · 사람이 직접 할 때: {r.saved}</div>
            <footer className="ai-card__foot">
              <span className="caption">{INV_ENGINE.name} {INV_ENGINE.version} · 기준 {formatDateTime(NOW)}</span>
              <span className="ai-card__spacer" />
              <Tag bordered>{terms.badges.virtualEngine}</Tag>
            </footer>
          </article>
          <div className="caption">{r.chart.title}</div>
          <div className="dm-chart dm-chart--m">
            <Chart ariaLabel={r.chart.title} categories={r.chart.categories} unit={r.chart.unit} fractionDigits={r.chart.digits} series={r.chart.series} thresholds={r.chart.thresholds} />
          </div>
          {r.chart.note && <div className="caption">{r.chart.note}</div>}
        </Panel>
      </div>
      <Panel title="원인 가설 검증" caption="유력 · 가능 · 배제와 근거">
        <table className="dm-table">
          <thead><tr><th>가설</th><th>지지 근거</th><th>반대 근거</th><th>판정</th></tr></thead>
          <tbody>
            {r.hypotheses.map((h) => (
              <tr key={h.h}>
                <td><strong>{h.h}</strong></td>
                <td>{h.support}</td>
                <td>{h.against}</td>
                <td><span className={`s4-verdict ${VERDICT_CLASS[h.verdict]}`}>{h.verdict}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <div className="dm-row">
        <Panel title="영향" caption={r.amount ? terms.badges.demoOnly : undefined}>
          <dl className="dm-ev">
            {r.impact.map(([k, v]) => (
              <div key={k}><dt className="caption">{k}</dt><dd className="num">{v}</dd></div>
            ))}
          </dl>
          {r.amount && (
            <div className="s4-amount">
              <span className="caption">금액 ({terms.badges.demoOnly})</span> <strong className="num">{krw(r.amount.krw)}</strong> <EffectMark kind={r.amount.kind} />
              <div className="caption">{r.amount.note}</div>
            </div>
          )}
          <div className="s4-links caption">
            근거 화면:{' '}
            {r.links.map((l) => (
              <Link key={l.label} to={link(l.to, l.params)}>{l.label || screenName(l.to)}</Link>
            ))}
          </div>
        </Panel>
        <Panel title="권장 조치" caption={d ? '판정됨' : '채택할 조치를 고르세요'}>
          <table className="dm-table">
            <thead><tr><th aria-label="채택" /><th>조치</th><th>담당</th><th>기한</th></tr></thead>
            <tbody>
              {r.actions.map((a, i) => (
                <tr key={a.text}>
                  <td>
                    <Checkbox
                      checked={d ? d.actions.includes(i) : checks[i]}
                      disabled={!!d}
                      onChange={(e) => setChecks((c) => c.map((x, k) => (k === i ? e.target.checked : x)))}
                      aria-label={`${a.text} 채택`}
                    />
                  </td>
                  <td>{a.text}</td>
                  <td className="s4-nowrap">{a.team}</td>
                  <td className="num s4-nowrap">{a.due}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3 className="s4-sub">확인하지 못한 것</h3>
          <ul className="s4-unk">
            {r.unknown.map((u) => <li key={u}>{u}</li>)}
          </ul>
          <div className="s4-decide">
            {d ? (
              <span className="caption dm-decided">
                <strong>{d.status}</strong>
                {d.status === '채택' ? ` · 조치 ${d.actions.length}개` : ` · 사유: ${d.reason}`} · {d.by} <span className="num">{d.at}</span>
                <Button size="small" onClick={undo}>{button('취소')}</Button>
              </span>
            ) : (
              <>
                <Button type="primary" disabled={!picked} onClick={() => decide('채택')}>{button('채택')}</Button>
                <span className="caption">고른 조치 {picked}개를 작업으로 등록합니다</span>
                <span className="ai-card__spacer" />
                <Select size="small" placeholder="기각 사유 (필수)" value={reason} onChange={setReason} options={REJECT_REASONS.map((x) => ({ value: x, label: x }))} aria-label="기각 사유" className="s4-reason" />
                <Button disabled={!reason} onClick={() => decide('기각')}>{button('기각')}</Button>
              </>
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}
