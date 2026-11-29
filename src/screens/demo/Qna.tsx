// DMO-130 질의응답 (P12 frame, exception: questions about the demo plant answered by a rule router
// over its Historian · MES · QMS · EMS data, with the tool-call trace and links to the DMO screens).
// Only the questions are kept (per viewer, browser storage); answers are recomputed each time.
import { useEffect, useRef, useState } from 'react';
import { Alert as Notice, Button, Input, Skeleton, Tag } from 'antd';
import { SendOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import { Panel } from '../../components/Panel';
import { StatusBadge } from '../../components/StatusBadge';
import { button, terms, type StatusLevel } from '../../config';
import { investigate, loadDemoContext, type DemoContext } from '../../data/demo/investigate';
import { EXAMPLE_QUESTIONS, QNA_ENGINE, SUPPORTED_SCOPE, answerQuestion, sourceCounts, type QnaAnswer } from '../../data/demo/qna';
import { qnaStore } from '../../data/demo/stores';
import { useLocalStore } from '../../data/localStore';
import { NOW, formatDateTime } from '../../data/time';
import { useAsync } from '../../patterns/common/useAsync';
import { useShellLink } from '../../shell/links';
import { SysBadge } from './SysBadge';
import type { DemoScreenProps } from './types';
import './stage4.css';

/** A question about each current alert, asked from the alert list. */
const ALERT_QUESTION: Record<string, string> = {
  maint: '라인이 왜 멈췄어?',
  energy: '이번 달 전력 피크는 언제였어?',
  data: '데이터가 안 들어오는 태그 있어?',
  quality: '지금 라인 상태는 어때?',
  prod: '난연제 재고 얼마나 남았어?'
};

export function Qna({ layout }: DemoScreenProps) {
  const { value, error } = useAsync(loadDemoContext, 'qna');
  if (error) return layout(<Notice type="error" showIcon message="시연 공장 데이터를 읽지 못했습니다" description={error} />);
  if (!value) return layout(<Skeleton active paragraph={{ rows: 12 }} />);
  return layout(<Body c={value} />, { bodyMode: 'fit' });
}

function Body({ c }: { c: DemoContext }) {
  const turns = useLocalStore(qnaStore);
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [turns.length]);
  const ask = (q: string) => {
    const s = q.trim();
    if (!s) return;
    qnaStore.set((prev) => [...prev, s]);
    setText('');
  };
  const alerts = investigate(c);
  return (
    <div className="s4-qna">
      <Panel className="s4-chat" title="시연 공장에 묻기" caption={`Historian · MES · QMS · EMS를 근거로 답하고 확인할 화면을 링크로 붙입니다 · ${QNA_ENGINE}`}>
        <div className="s4-log" aria-live="polite">
          {!turns.length && (
            <div className="s4-empty caption">
              <p><strong>시연 공장 데이터에 대해 물어보세요.</strong> 답마다 어떤 시스템의 어떤 데이터를 봤는지(도구 호출)와 근거 표, 근거 화면 링크가 붙습니다.</p>
              <p>아래 예시를 누르거나 직접 입력하세요. 연결된 데이터 밖의 질문(주가, 날씨 등)에는 답을 지어내지 않고 지원 범위를 안내합니다.</p>
            </div>
          )}
          {turns.map((q, i) => (
            <Turn key={`${i}-${q}`} q={q} a={answerQuestion(c, q)} />
          ))}
          <div ref={end} />
        </div>
        <div className="s4-chips">
          {EXAMPLE_QUESTIONS.map((q) => (
            <Tag.CheckableTag key={q} checked={false} onChange={() => ask(q)} className="s4-chip">
              {q}
            </Tag.CheckableTag>
          ))}
        </div>
        <form
          className="s4-input"
          onSubmit={(e) => {
            e.preventDefault();
            ask(text);
          }}
        >
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="예: 워밍롤 상태 알려줘 · 로트 CAL1-260929-07 이력" aria-label="질문" />
          <Button htmlType="submit" type="primary" icon={<SendOutlined />} disabled={!text.trim()}>
            {button('질문')}
          </Button>
          {turns.length > 0 && (
            <Button onClick={() => qnaStore.reset()} title="이 브라우저의 질문 기록을 지웁니다">
              {button('삭제')}
            </Button>
          )}
        </form>
      </Panel>
      <div className="s4-side">
        <Panel title="연결된 데이터" caption={`기준 ${formatDateTime(NOW)}`}>
          <div className="s4-sources">
            {sourceCounts(c).map((s) => (
              <div key={s.sys} className="s4-source">
                <SysBadge sys={s.sys} />
                <strong className="num">{s.value.toLocaleString('ko-KR')}</strong> <span className="caption">{s.unit}</span>
                <div className="caption">{s.note}</div>
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="처리 방식">
          <ol className="s4-steps caption">
            <li><strong>질문</strong> 자연어로 묻기</li>
            <li><strong>해석</strong> 규칙 해석기가 질문 유형·설비·태그·로트를 찾음</li>
            <li><strong>도구 호출</strong> 화면과 같은 계산 함수로 Historian·MES·QMS·EMS 조회</li>
            <li><strong>답 + 근거</strong> 숫자는 도구 결과에서만, 근거 화면 링크</li>
          </ol>
          <div className="caption">문장을 만드는 언어 모델은 쓰지 않습니다. 같은 질문·같은 데이터에는 같은 답입니다. 질문 기록은 이 브라우저에만 남습니다.</div>
        </Panel>
        <Panel title="지원 범위">
          <ul className="s4-scope caption">
            {SUPPORTED_SCOPE.map((s) => <li key={s}>{s}</li>)}
          </ul>
        </Panel>
        <Panel title="지금 알림" caption="누르면 관련 질문을 합니다">
          <div className="s4-alerts">
            {alerts.map((x) => (
              <button type="button" key={x.id} className="s4-alert" onClick={() => ask(ALERT_QUESTION[x.area] ?? '지금 라인 상태는 어때?')}>
                <StatusBadge level={x.level} />
                <span>{x.title}</span>
              </button>
            ))}
          </div>
        </Panel>
      </div>
    </div>
  );
}

const NUMERIC = /^[-+\d.,% ]+[a-zA-Z%/℃]*$/;
const LEVEL: Record<string, StatusLevel> = { 긴급: 'critical', 주의: 'warning', 참고: 'info', 정상: 'normal' };
/** Status words are drawn as status badges (shape + color + text); 미수신 as the missing mark. */
function Cell({ v }: { v: string }) {
  if (v === '미수신') return <span className="s4-missing">미수신</span>;
  const lv = LEVEL[v.split(' ')[0]];
  return lv ? <StatusBadge level={lv} label={v} /> : <>{v}</>;
}

function Turn({ q, a }: { q: string; a: QnaAnswer }) {
  const link = useShellLink();
  return (
    <div className="s4-turn">
      <div className="s4-q">{q}</div>
      <div className="s4-a">
        <div className="s4-a__who caption">
          <strong>{QNA_ENGINE}</strong>
          <Tag bordered>{terms.badges.virtualEngine}</Tag>
        </div>
        <details className="s4-trace" open={a.intent !== 'refuse' && a.intent !== 'unknown'}>
          <summary className="caption">도구 호출 {a.tools.length}회 — 어떤 데이터를 봤는지</summary>
          <ol className="s4-tools">
            {a.tools.map((t, i) => (
              <li key={i}>
                <div><SysBadge sys={t.sys} /><code className="s4-fn">{t.fn}</code> <span className="caption">({t.args})</span></div>
                <div className="s4-out">→ {t.out}</div>
              </li>
            ))}
          </ol>
        </details>
        {a.paras.map((p) => <p key={p} className="s4-para">{p}</p>)}
        {a.supported && (
          <ul className="s4-scope">
            {a.supported.map((s) => <li key={s}>{s}</li>)}
          </ul>
        )}
        {a.table && (
          <table className="dm-table s4-evtable">
            <thead><tr>{a.table.columns.map((h) => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>
              {a.table.rows.map((r, i) => (
                <tr key={i}>{r.map((v, k) => <td key={k} className={k > 0 && NUMERIC.test(v) ? 'n' : ''}><Cell v={v} /></td>)}</tr>
              ))}
            </tbody>
          </table>
        )}
        {a.links.length > 0 && (
          <div className="s4-links">
            <span className="caption">근거 화면</span>
            {a.links.map((l) => (
              <Link key={l.label} to={link(l.to, l.params)} className="s4-link">
                <SysBadge sys={l.sys} />{l.label}
              </Link>
            ))}
          </div>
        )}
        <div className="caption s4-foot">도구 {a.tools.length}회 · 근거 {a.links.length}건 · 숫자는 도구 결과에서만 가져옴</div>
      </div>
    </div>
  );
}
