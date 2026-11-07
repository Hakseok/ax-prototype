// The AI assistant conversation, shared by the top-bar question box, the drawer and AIX-010 (D-17).
// Questions the rule-based interpreter knows are answered by it and recomputed each time (same
// question, same data, same answer). Other questions go to the local language model in DB mode
// (D-78); its answer is checked against the tool results and stored with the turn, so reopening
// the conversation does not ask the model again.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Button, Empty, Input, Skeleton, Steps, Tag } from 'antd';
import { SendOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import { AiResultCard } from '../components/AiResultCard';
import { button, terms } from '../config';
import { answer, EXAMPLE_QUESTIONS, SUPPORTED } from '../data/assistant';
import { askLlm, fetchLlmStatus, logQuestion, warmUpLlm, type LlmAnswer, type LlmStage, type LlmStatus } from '../data/assistantLlm';
import { useIndustry } from '../data/industry';
import { createLocalStore, useLocalStore } from '../data/localStore';
import { DATA_MODE } from '../data/reader';
import { useAsync } from '../patterns/common/useAsync';
import { useApp } from './AppContext';
import './AssistantPanel.css';

interface Turn {
  id?: string;
  question: string;
  sites: string[];
  /** The local model's answer, kept once it is done. */
  llm?: LlmAnswer;
  /** Written to the question log (DB mode). */
  logged?: boolean;
}
export const assistantStore = createLocalStore<Turn[]>('assistant', []);

let seq = 0;
/** Add a question to the conversation (top bar, examples, the panel's own box). */
export const askAssistant = (question: string, sites: string[]) => {
  const q = question.trim();
  if (!q) return;
  assistantStore.set((prev) => [...prev, { id: `T${prev.length + 1}-${seq++}`, question: q, sites }]);
};
const updateTurn = (id: string, patch: Partial<Turn>) => assistantStore.set((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));

// ---------- local model status ----------

let status: LlmStatus | null = null;
let statusAt = 0;
const statusListeners = new Set<() => void>();
const refreshStatus = () => {
  if (Date.now() - statusAt < 30_000) return;
  statusAt = Date.now();
  void fetchLlmStatus().then((s) => {
    status = s;
    statusListeners.forEach((l) => l());
    if (s.available) void warmUpLlm();
  });
};
export const useLlmStatus = (): LlmStatus | null => {
  useEffect(refreshStatus, []);
  return useSyncExternalStore(
    (l) => {
      statusListeners.add(l);
      return () => statusListeners.delete(l);
    },
    () => status
  );
};

// ---------- answers in progress (kept outside React so a closed drawer does not lose them) ----------

interface Progress {
  stage: LlmStage;
  text: string;
}
const running = new Map<string, Progress>();
const progressListeners = new Set<() => void>();
const emitProgress = () => progressListeners.forEach((l) => l());
const useProgress = (id: string) =>
  useSyncExternalStore(
    (l) => {
      progressListeners.add(l);
      return () => progressListeners.delete(l);
    },
    () => running.get(id)
  );

function startLlm(turn: Turn & { id: string }, sites: string[], allowed: string[], userId: string, model: string) {
  if (running.has(turn.id)) return;
  running.set(turn.id, { stage: 'tools', text: '' });
  emitProgress();
  void askLlm(turn.question, { allowedSites: allowed, selectedSites: sites }, model, (stage, text) => {
    running.set(turn.id, { stage, text });
    emitProgress();
  }).then((a) => {
    running.delete(turn.id);
    updateTurn(turn.id, { llm: a, logged: true });
    emitProgress();
    logQuestion({ userId, siteIds: sites, question: turn.question, route: a.route, answer: a.text || a.draft || '', calls: a.calls, check: a.check, model: a.model, ms: a.ms });
  });
}

// ---------- panel ----------

export function AssistantPanel({ full = false }: { full?: boolean }) {
  const app = useApp();
  const turns = useLocalStore(assistantStore);
  const llm = useLlmStatus();
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [turns.length]);
  const ask = (q: string) => {
    askAssistant(q, app.selectedSiteIds);
    setText('');
  };
  const llmOn = !!llm?.available;
  return (
    <div className={`assistant-panel${full ? ' assistant-panel--full' : ''}`}>
      <div className="assistant-panel__log" aria-live="polite">
        {!turns.length && (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              <span className="caption">
                {llmOn
                  ? '시스템 데이터에 대해 자유롭게 물어보세요. 숫자는 화면과 같은 계산 함수에서 가져오고, 로컬 LLM이 쓴 문장은 데이터와 대조해 검증한 뒤 보여 줍니다.'
                  : `지표 값, 가장 낮은 라인과 이유, 불량 원인, 정비가 필요한 설비, AX 효과, 클레임 로트, 에너지 낭비를 물어볼 수 있습니다. 답은 ${terms.badges.virtualEngine}이 데이터에서 계산하고 근거와 화면 링크를 붙입니다.`}
              </span>
            }
          />
        )}
        {turns.map((t, i) => (
          <TurnView key={t.id ?? `${i}-${t.question}`} turn={t.id ? (t as Turn & { id: string }) : { ...t, id: `legacy-${i}` }} llm={llm} />
        ))}
        <div ref={end} />
      </div>
      <div className="assistant-panel__examples">
        {EXAMPLE_QUESTIONS.map((q) => (
          <Tag.CheckableTag key={q} checked={false} onChange={() => ask(q)} className="assistant-panel__example">
            {q}
          </Tag.CheckableTag>
        ))}
      </div>
      <form
        className="assistant-panel__input"
        onSubmit={(e) => {
          e.preventDefault();
          ask(text);
        }}
      >
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="질문을 입력하세요. 예: 이번 달 OEE가 가장 낮은 라인과 이유는?" aria-label="질문" />
        <Button htmlType="submit" type="primary" icon={<SendOutlined />} disabled={!text.trim()}>
          {button('질문')}
        </Button>
        {turns.length > 0 && (
          <Button onClick={() => assistantStore.reset()} title="대화 기록을 지웁니다">
            {button('삭제')}
          </Button>
        )}
      </form>
      <p className="caption assistant-panel__note">
        {llmOn
          ? `규칙 기반 해석기가 아는 질문은 바로 답하고, 나머지는 로컬 LLM(${llm.model}, 이 PC에서 실행)이 답합니다. 금액은 ${terms.badges.demoOnly}입니다.`
          : `규칙 기반 질의 해석기(가상 엔진)입니다. 지원하지 않는 질문에는 답을 만들지 않고 지원 범위를 안내합니다. 금액은 ${terms.badges.demoOnly}입니다.${DATA_MODE === 'db' && llm && !llm.available ? ` 로컬 LLM 미연결: ${llm.error ?? ''}` : ''}`}
      </p>
    </div>
  );
}

/** The tool each rule intent stands for, so the question log reads the same for both routes. */
const RULE_TOOL: Record<string, string> = {
  metricValue: 'get_metric', rankLine: 'rank_lines', defectCause: 'defect_cause', maintenance: 'equipment_health', axEffect: 'ax_effect', claimLots: 'claim_lots', energyWaste: 'energy_waste'
};

/** Rule answers that need no model: every intent except the loose "a metric word" fallback. */
const ruleKnows = (intent: string | null) => intent !== null && intent !== 'metricValue';

function TurnView({ turn, llm }: { turn: Turn & { id: string }; llm: LlmStatus | null }) {
  const app = useApp();
  const ind = useIndustry();
  // Only the sites the user may still see.
  const sites = turn.sites.filter((s) => app.allowedSites.some((a) => a.id === s));
  const scope = sites.length ? sites : app.selectedSiteIds;
  const { value } = useAsync(() => answer(turn.question, scope), `${turn.question}|${scope}|${ind.templateId}`);
  const progress = useProgress(turn.id);
  const allowed = app.allowedSites.map((s) => s.id);
  // The model answers what the rules do not know, when it is reachable and the turn has no answer yet.
  const toModel = !!value && !ruleKnows(value.payload.intent) && !!llm?.available;
  useEffect(() => {
    if (!ind.hasData || !value || turn.llm) return;
    if (toModel) startLlm(turn, scope, allowed, app.user.id, llm!.model);
    else if (llm && !turn.logged) {
      updateTurn(turn.id, { logged: true });
      const intent = value.payload.intent;
      logQuestion({
        userId: app.user.id, siteIds: scope, question: turn.question, route: intent === null ? 'guide' : intent === 'siteScope' ? 'scope' : 'rule', answer: value.conclusion,
        calls: intent && RULE_TOOL[intent] ? [{ name: RULE_TOOL[intent], args: value.payload.params, ok: true }] : undefined
      });
    }
  }, [value, toModel, turn.llm, llm]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="assistant-turn">
      <div className="assistant-turn__q">{turn.question}</div>
      {!ind.hasData ? (
        <div className="assistant-turn__a caption">{ind.template.name} 템플릿은 데이터가 연계되지 않아 답하지 않습니다. 상단 안내에서 자동차 부품으로 되돌리면 답할 수 있습니다.</div>
      ) : turn.llm ? (
        <LlmAnswerView a={turn.llm} />
      ) : progress || (toModel && !turn.llm) ? (
        <LlmProgressView p={progress ?? { stage: 'tools', text: '' }} />
      ) : !value ? (
        <Skeleton active paragraph={{ rows: 2 }} />
      ) : value.payload.intent === null || value.payload.intent === 'siteScope' ? (
        <div className="assistant-turn__a">
          <p className="assistant-turn__text">{value.conclusion}</p>
          <ul className="assistant-turn__list">
            {value.payload.supported?.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="assistant-turn__a">
          <AiResultCard result={value} compact={!value.evidence.length} />
          <div className="assistant-turn__params caption">
            {Object.entries(value.payload.params).map(([k, v]) => (
              <span key={k}>
                {PARAM_LABELS[k] ?? k}: {v}
              </span>
            ))}
          </div>
          <RowsTable rows={value.payload.rows ?? []} />
          <Links links={value.payload.links} />
        </div>
      )}
    </div>
  );
}

const STAGES: { key: LlmStage; title: string }[] = [
  { key: 'tools', title: '질문 해석' },
  { key: 'data', title: '데이터 조회' },
  { key: 'writing', title: '답 작성' },
  { key: 'checking', title: '검증' }
];

function LlmProgressView({ p }: { p: Progress }) {
  return (
    <div className="assistant-turn__a">
      <Steps size="small" current={STAGES.findIndex((s) => s.key === p.stage)} items={STAGES.map((s) => ({ title: s.title }))} className="assistant-llm__steps" />
      {p.text ? (
        <p className="assistant-turn__text assistant-llm__draft">
          {p.text}
          <span className="caption"> · 작성 중, 검증 전</span>
        </p>
      ) : (
        <Skeleton active paragraph={{ rows: 1 }} title={false} />
      )}
    </div>
  );
}

const KIND_NOTE: Record<string, string> = { money: `금액은 ${terms.badges.demoOnly} 가상 단가`, candidate: '원인은 후보(상관 분석)', forecast: '잔여수명·회수 시점은 예상' };

function LlmAnswerView({ a }: { a: LlmAnswer }) {
  const seconds = (a.ms.total / 1000).toFixed(1);
  return (
    <div className="assistant-turn__a">
      <div className="assistant-llm__meta caption">
        {a.route === 'llm' || a.route === 'table' ? (
          <>
            <Tag bordered>로컬 LLM · 생성형 답변</Tag>
            <span>
              {a.model} · {seconds}초
            </span>
            {a.route === 'llm' ? (
              <span>{a.check.numbers ? `검증 통과: 숫자 ${a.check.numbers}개 모두 데이터와 일치` : '검증 통과: 숫자 없음, 범위·표현 확인'}</span>
            ) : (
              <span>검증 실패로 문장 대신 데이터를 보여 줍니다</span>
            )}
          </>
        ) : (
          <span>{seconds}초</span>
        )}
      </div>
      {a.route === 'table' ? (
        <p className="assistant-turn__text caption">검증하지 못한 이유: {a.check.failures.join(' · ')}</p>
      ) : (
        <p className="assistant-turn__text">{a.text}</p>
      )}
      {a.route === 'guide' && (
        <ul className="assistant-turn__list">
          {SUPPORTED.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      )}
      {a.kinds.length > 0 && (
        <div className="assistant-turn__params caption">
          {a.kinds.map((k) => (
            <span key={k}>{KIND_NOTE[k]}</span>
          ))}
        </div>
      )}
      {a.outputs
        .filter((o) => o.ok)
        .map((o, i) => (
          <div key={`${o.title}-${i}`} className="assistant-llm__evidence">
            <div className="caption">근거 · {o.title}</div>
            <RowsTable rows={o.rows} wrap />
            <Links links={o.links} />
          </div>
        ))}
    </div>
  );
}

/** `wrap`: values are phrases (tool evidence), not single figures, so they wrap like text. */
function RowsTable({ rows, wrap = false }: { rows: { label: string; value: string }[]; wrap?: boolean }) {
  if (!rows.length) return null;
  return (
    <table className="data-table">
      <tbody>
        {rows.map((r, i) => (
          <tr key={`${r.label}-${i}`}>
            <td>{r.label}</td>
            <td className={wrap ? 'assistant-llm__value' : 'num num-col'}>{r.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Links({ links }: { links: { label: string; to: string }[] }) {
  if (!links.length) return null;
  return (
    <div className="assistant-turn__links">
      {links.map((l) => (
        <Link key={l.to} to={l.to}>
          {l.label}
        </Link>
      ))}
    </div>
  );
}

const PARAM_LABELS: Record<string, string> = { period: '기간', metric: '지표', sites: '사업장' };
