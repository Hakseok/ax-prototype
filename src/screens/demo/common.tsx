// Shared parts of the demo plant analytics screens (D-82): data hook, frame, source tags and the
// judged result card of the analysis engine. Screens only display results from src/data/demo.
import { useState, type ReactNode } from 'react';
import { Alert as Notice, Button, Input, Skeleton, Tag } from 'antd';
import { button, terms } from '../../config';
import { confidenceLabel } from '../../components/AiResultCard';
import { analyse, ENGINE, ENGINE_MODEL, T0, T_END, loadCalenderData, md, type Analytics, type RecDecision } from '../../data/demo/analytics';
import { useLocalStore, type LocalStore } from '../../data/localStore';
import { decideRec, undoRec } from '../../data/demo/stores';
import { DAY, NOW, formatDateTime } from '../../data/time';
import { useAsync } from '../../patterns/common/useAsync';
import { useApp } from '../../shell/AppContext';
import '../../components/AiResultCard.css';
import './demo.css';

export const useCalender = () => useAsync(async () => analyse(await loadCalenderData()), 'cal1');

/** Loading and error states, then the body built from the analytics. */
export function WithAnalytics({ children }: { children: (a: Analytics) => ReactNode }) {
  const { value, error } = useCalender();
  if (error) return <Notice type="error" showIcon message="시연 공장 데이터를 읽지 못했습니다" description={error} />;
  if (!value) return <Skeleton active paragraph={{ rows: 10 }} />;
  return <>{children(value)}</>;
}

export const PERIOD_TEXT = `분석 기간 ${md(T0)} 06:00 ~ ${md(T_END - DAY)} (생산일 30일) · 기준 ${formatDateTime(NOW)}`;

export function SourceTag({ s }: { s: string }) {
  return <span className="dm-src">{s}</span>;
}

export function Callout({ children, engine }: { children: ReactNode; engine?: boolean }) {
  return (
    <div className="dm-callout">
      <div>{children}</div>
      {engine && (
        <div className="caption">
          {ENGINE} · 사람이 확인해야 하는 해석입니다 <Tag bordered>{terms.badges.virtualEngine}</Tag>
        </div>
      )}
    </div>
  );
}

export function Hint({ children }: { children: ReactNode }) {
  return (
    <div className="dm-hint caption">
      <strong>읽는 법</strong> {children}
    </div>
  );
}

/** Small range bar: all lots (P10~P90), recommended range, a marker. Positions are percentages. */
export function RangeBar({ min, max, all, rec, mark, frame }: { min: number; max: number; all: [number, number]; rec: [number, number]; mark?: number | null; frame?: [number, number] }) {
  const sc = (v: number) => Math.max(0, Math.min(100, ((v - min) / (max - min || 1)) * 100));
  return (
    <div className="dm-range" role="img" aria-label="분포와 권장 범위">
      <span className="dm-range__all" style={{ left: `${sc(all[0])}%`, width: `${sc(all[1]) - sc(all[0])}%` }} />
      <span className="dm-range__rec" style={{ left: `${sc(rec[0])}%`, width: `${Math.max(1, sc(rec[1]) - sc(rec[0]))}%` }} />
      {frame && <span className="dm-range__frame" style={{ left: `${sc(frame[0])}%`, width: `${Math.max(1, sc(frame[1]) - sc(frame[0]))}%` }} />}
      {mark != null && <span className="dm-range__mark" style={{ left: `${sc(mark)}%` }} />}
    </div>
  );
}

export interface EngineResultProps {
  kind: string;
  target: string;
  conclusion: ReactNode;
  confidence: number;
  evidence: [string, string][];
  /** Decision record key; omit for an interpretation that is not judged. */
  decisionKey?: string;
  store?: LocalStore<Record<string, RecDecision>>;
  children?: ReactNode;
}

/** Result of the analysis engine (guide 10): kind, target, conclusion, confidence, evidence, model,
 *  and the people's judgement 채택 · 보류 · 기각 (기각 needs a reason). */
export function EngineResult({ kind, target, conclusion, confidence, evidence, decisionKey, store, children }: EngineResultProps) {
  const app = useApp();
  const decisions = useLocalStore(store ?? EMPTY);
  const [reasonFor, setReasonFor] = useState<'기각' | '보류' | null>(null);
  const [reason, setReason] = useState('');
  const d = decisionKey ? decisions[decisionKey] : undefined;
  const pct = Math.round(confidence * 100);
  return (
    <article className={`ai-card${d?.status === '기각' ? ' ai-card--rejected' : ''}`} aria-label={`${kind} 결과`}>
      <header className="ai-card__head">
        <span className="ai-card__kind">{kind}</span>
        <span className="caption ai-card__target">{target}</span>
        <span className="ai-card__spacer" />
        <Tag bordered>{terms.badges.virtualEngine}</Tag>
        <span className="caption num">{formatDateTime(NOW)}</span>
      </header>
      <div className="ai-card__conclusion dm-conclusion">{conclusion}</div>
      <div className="ai-card__confidence">
        <span className="caption">신뢰도</span>
        <span className="ai-card__meter" role="img" aria-label={`신뢰도 ${pct}%`}>
          <span className="ai-card__meter-fill" style={{ width: `${pct}%` }} />
        </span>
        <strong>{confidenceLabel(confidence)}</strong> <span className="num caption">{pct} %</span>
      </div>
      {evidence.length > 0 && (
        <dl className="dm-ev">
          {evidence.map(([k, v]) => (
            <div key={k}>
              <dt className="caption">{k}</dt>
              <dd className="num">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {children}
      <footer className="ai-card__foot">
        <span className="caption">
          {ENGINE_MODEL.name} {ENGINE_MODEL.version} · 학습 {md(T0)}~{md(T_END - DAY)}
        </span>
        <span className="ai-card__spacer" />
        {decisionKey && store && (d ? (
          <span className="caption dm-decided">
            <strong>{d.status}</strong>
            {d.reason && ` · ${d.reason}`} · {d.by} <span className="num">{d.at}</span>
            <Button size="small" onClick={() => undoRec(store, decisionKey)}>
              {button('취소')}
            </Button>
          </span>
        ) : reasonFor ? (
          <span className="ai-card__reject">
            <Input size="small" placeholder={`${reasonFor} 사유${reasonFor === '기각' ? ' (필수)' : ''}`} value={reason} onChange={(e) => setReason(e.target.value)} aria-label={`${reasonFor} 사유`} />
            <Button size="small" onClick={() => setReasonFor(null)}>
              {button('취소')}
            </Button>
            <Button
              size="small"
              disabled={reasonFor === '기각' && !reason.trim()}
              onClick={() => {
                decideRec(store, decisionKey, reasonFor, reason.trim(), app.user.name);
                setReasonFor(null);
                setReason('');
              }}
            >
              {button(reasonFor)}
            </Button>
          </span>
        ) : (
          <>
            <Button size="small" onClick={() => setReasonFor('기각')}>
              {button('기각')}
            </Button>
            <Button size="small" onClick={() => setReasonFor('보류')}>
              {button('보류')}
            </Button>
            <Button size="small" onClick={() => decideRec(store, decisionKey, '채택', '', app.user.name)}>
              {button('채택')}
            </Button>
          </>
        ))}
      </footer>
    </article>
  );
}
const NONE: Record<string, RecDecision> = {};
const EMPTY: LocalStore<Record<string, RecDecision>> = { get: () => NONE, set: () => undefined, subscribe: () => () => undefined, reset: () => undefined };
