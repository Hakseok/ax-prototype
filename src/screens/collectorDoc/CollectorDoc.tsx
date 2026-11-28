// SET-100 수집기 구성도 (D-84): the design document of the Historian collector (edge) as an
// in-app document — table of contents on the left, sections on the right. A screen of its own
// (exception in config/screens/SET-100.json): P10 builds period reports, this is a long document.
// Figures measured in another project's development tests are left out; what they claimed is
// stated as a design goal without numbers. Only generic or open technology names are used.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Steps } from 'antd';
import { Link, useSearchParams } from 'react-router-dom';
import { Panel } from '../../components/Panel';
import { button } from '../../config';
import { commFacts, loadComm } from '../../data/commMonitor';
import { useAsync } from '../../patterns/common/useAsync';
import { useShellLink } from '../../shell/links';
import { ScreenLayout } from '../../shell/ScreenLayout';
import type { TemplateProps } from '../../shell/ScreenHost';
import { FLOW_SCENES, FlowDiagram, TopologyDiagram } from './diagrams';
import '../../patterns/common/patterns.css';
import './CollectorDoc.css';

const SECTIONS = [
  ['overview', '한눈에 보기'],
  ['topology', '공장·네트워크 구성'],
  ['software', '소프트웨어 구조'],
  ['dataflow', '데이터 흐름'],
  ['reliability', '통신 신뢰성'],
  ['failures', '장애 시 동작'],
  ['change', '설비 변경과 데이터 추가'],
  ['adapter', 'HMI 어댑터 구현'],
  ['operation', '운영과 감시'],
  ['status', '남은 일']
] as const;
type SectionId = (typeof SECTIONS)[number][0];

function Section({ id, eyebrow, title, lede, children }: { id: SectionId; eyebrow: string; title: string; lede?: ReactNode; children: ReactNode }) {
  return (
    <section id={`doc-${id}`} className="doc-section" data-section={id}>
      <span className="doc-eyebrow">{eyebrow}</span>
      <h2 className="doc-h2">{title}</h2>
      {lede && <p className="doc-lede">{lede}</p>}
      {children}
    </section>
  );
}

function Table({ head, rows, num = [] }: { head: string[]; rows: ReactNode[][]; num?: number[] }) {
  return (
    <div className="doc-table-wrap">
      <table className="data-table doc-table">
        <thead>
          <tr>{head.map((h) => <th key={h}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>{r.map((c, j) => <td key={j} className={num.includes(j) ? 'num num-col' : undefined}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const Steps1 = ({ items }: { items: [string, ReactNode][] }) => (
  <ol className="doc-steps">
    {items.map(([b, t]) => (
      <li key={b}>
        <b>{b}</b>
        <span>{t}</span>
      </li>
    ))}
  </ol>
);

const Cards = ({ items }: { items: [string, ReactNode, string?][] }) => (
  <div className="doc-grid2">
    {items.map(([h, p, goal]) => (
      <div key={h} className="doc-card">
        <h3 className="doc-h3">{h}</h3>
        <p>{p}</p>
        {goal && <span className="doc-goal">설계 목표 · {goal}</span>}
      </div>
    ))}
  </div>
);

const Checks = ({ items, open }: { items: string[]; open?: boolean }) => (
  <ul className={`doc-checks${open ? ' doc-checks--open' : ''}`}>
    {items.map((i) => <li key={i}>{i}</li>)}
  </ul>
);

const Pill = ({ children, tone = 'plain' }: { children: ReactNode; tone?: 'plain' | 'accent' }) => <span className={`doc-pill doc-pill--${tone}`}>{children}</span>;

function DataFlow() {
  const [i, setI] = useState(0);
  const scene = FLOW_SCENES[i];
  return (
    <div className="doc-player">
      <FlowDiagram scene={scene} />
      <div className="doc-player__caption" aria-live="polite">
        <span className="caption num">{i + 1} / {FLOW_SCENES.length}</span>
        <b>{scene.title}</b>
        <p>{scene.text}</p>
      </div>
      <div className="doc-player__controls">
        <Button disabled={i === 0} onClick={() => setI(i - 1)}>{button('이전')}</Button>
        <Steps
          className="doc-player__steps"
          size="small"
          type="inline"
          current={i}
          onChange={setI}
          items={FLOW_SCENES.map((s) => ({ title: s.chip }))}
        />
        <Button disabled={i === FLOW_SCENES.length - 1} onClick={() => setI(i + 1)}>{button('다음')}</Button>
      </div>
      <p className="caption">단계 그림은 처리 순서를 설명하는 그림이며 실제 값의 흐름(측정)이 아닙니다. 장면 이름을 눌러 원하는 단계로 갈 수 있습니다.</p>
    </div>
  );
}

const CODE = `// Collector.Core — 모든 PLC 어댑터가 구현하는 계약
public interface IHmiReader : IAsyncDisposable
{
    // 태그 목록은 여기서 한 번만 로드한다. 두 번째 호출은 거부한다.
    Task InitializeAsync(IReadOnlyList<TagConfig> tags, CancellationToken ct);

    // 태그별 샘플을 돌려준다. 개별 태그 실패는 Quality.Bad 샘플로,
    // 통신 전체 장애일 때만 HmiCommunicationException을 던진다.
    Task<IReadOnlyList<TagSample>> ReadAllAsync(CancellationToken ct);

    bool IsCommunicationHealthy { get; }
}`;

const TAGMASTER = `{
  "tagId": "ASN-PR1-M01.HYD.PRESSURE",
  "plcAddress": "D1200",
  "dataType": "Float",
  "category": "AnalogFast",
  "sparkplugMetric": "press/ASN-PR1/M01/hyd_pressure",
  "euMin": 0,
  "euMax": 250
}`;

export function CollectorDoc({ entry, badges }: TemplateProps) {
  const link = useShellLink();
  const [params, setParams] = useSearchParams();
  const { value: data } = useAsync(loadComm, 'comm');
  const facts = data ? commFacts(data) : null;
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [current, setCurrent] = useState<SectionId>((params.get('sec') as SectionId) ?? 'overview');

  const go = (id: SectionId, smooth = true) => {
    document.getElementById(`doc-${id}`)?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
    setCurrent(id);
    setParams((p) => {
      const n = new URLSearchParams(p);
      n.set('sec', id);
      return n;
    }, { replace: true });
  };

  // Open at the section in the address, then follow the scroll for the table of contents.
  useEffect(() => {
    const sec = params.get('sec') as SectionId | null;
    if (sec) document.getElementById(`doc-${sec}`)?.scrollIntoView({ block: 'start' });
    const root = bodyRef.current?.closest('.screen__body');
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setCurrent((top.target as HTMLElement).dataset.section as SectionId);
      },
      { root, rootMargin: '0% 0% -70% 0%' }
    );
    root.querySelectorAll('.doc-section').forEach((el) => io.observe(el));
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <ScreenLayout entry={entry} badges={badges}>
      <div className="doc" ref={bodyRef}>
        <nav className="doc-toc" aria-label="목차">
          <span className="doc-eyebrow">목차</span>
          {SECTIONS.map(([id, label]) => (
            <a key={id} href={`#doc-${id}`} className={current === id ? 'doc-toc__on' : undefined} aria-current={current === id ? 'true' : undefined} onClick={(e) => { e.preventDefault(); go(id); }}>
              {label}
            </a>
          ))}
          <span className="caption">관련 화면: <Link to={link('SET-090')}>설비 통신 관제</Link></span>
        </nav>
        <article className="doc-main">
          <Panel className="doc-top">
            <span className="doc-eyebrow">설비 데이터 Edge 콜렉터 · 설계 문서</span>
            <h1 className="doc-h1">Historian 수집기 구성도</h1>
            <p className="doc-lede">
              각 사업장의 설비 PLC 값을 읽어 바뀐 값만 골라 로컬 디스크에 먼저 저장하고, 본사 MQTT 브로커로 잃지 않고 보내는 Edge 소프트웨어입니다. 이 문서는 구조, 공장 네트워크 구성, 통신 신뢰성, 장애 시 동작, 설비 변경 시 데이터 추가 절차, PLC별 HMI 어댑터 개발 방식을 설명합니다.
            </p>
            <div className="doc-chips">
              {['.NET · Windows 서비스', 'MQTT 3.1.1 · Sparkplug B', 'SQLite WAL 스풀', 'PLC 전용 프로토콜 · OPC UA · Modbus TCP'].map((c) => <Pill key={c}>{c}</Pill>)}
            </div>
            <p className="caption">문서 속 수치는 설계 값(설정 기본값)이며 측정값이 아닙니다. 실제 브로커·PLC 검증은 남아 있습니다.</p>
          </Panel>

          <Section id="overview" eyebrow="Overview" title="한눈에 보기" lede="코드는 하나이고, 라인 유형에 따라 배포 구성만 다릅니다. 일반 라인도 설정만 바꾸면 PC 2대 구성으로 늘릴 수 있습니다.">
            <div className="doc-facts">
              <div className="doc-fact"><b className="num">{facts ? facts.collectors : '-'}</b><span>수집 장치(라인 단위, 이 가상 회사 기준). 장치마다 수집 PC를 둡니다</span></div>
              <div className="doc-fact"><b className="num">{facts ? facts.redundant : '-'}</b><span>중요 라인. PC 2대 Hot-Standby, 발행은 Active만</span></div>
              <div className="doc-fact"><b className="num">{facts ? facts.single : '-'}</b><span>일반 라인. PC 1대, 워치독과 무중단 설정 반영</span></div>
              <div className="doc-fact"><b className="num">1 s</b><span>기본 폴링 주기(설정값). 바뀐 값만 발행(예외 기반 보고)</span></div>
            </div>
            <ul className="doc-principles">
              {[
                ['통신 계층 격리', 'PLC·HMI 라이브러리 호출은 HMI 어댑터(IHmiReader) 안에만 둡니다. 기종이 바뀌어도 나머지 코드는 그대로입니다.'],
                ['저장 후 전송', '발행할 값은 먼저 로컬 SQLite에 기록하고, 브로커가 수신을 확인(PUBACK)한 뒤에만 지웁니다.'],
                ['무손실 우선순위', 'Digital·Counter·Alarm과 Bad 품질은 Priority 큐로 보내며 폐기하지 않습니다. Analog만 필터·압축합니다.'],
                ['통신 두절 ≠ 무변화', 'PLC를 읽지 못하면 이전 값을 반복하지 않고 Quality=Bad를 한 번 기록합니다.'],
                ['설정 외부화', '태그, 주소, deadband, heartbeat는 태그마스터(JSON)에 두고 코드에 넣지 않습니다.'],
                ['감독 계층 분리', '콜렉터는 "지금 발행하는가"만 압니다. 누가 Active가 될지는 Supervisor가 정합니다.']
              ].map(([b, t]) => (
                <li key={b}><b>{b}</b><span>{t}</span></li>
              ))}
            </ul>
          </Section>

          <Section id="topology" eyebrow="Topology" title="공장·네트워크 구성" lede="수집 PC는 설비망(OT)의 PLC를 폴링하고, 사내 WAN을 통해 본사 MQTT 브로커로 바깥 방향 연결만 맺습니다. 본사에서 공장으로 들어오는 연결은 없습니다.">
            <div className="doc-figure"><TopologyDiagram /></div>
            <p className="caption">실선 화살표는 데이터 흐름, 점선은 대기·예비 경로입니다. 중요 라인은 두 PC가 모두 PLC를 읽지만 브로커로 발행하는 것은 Active 한 대뿐입니다.</p>
            <Table
              head={['구간', '방식', '방향', '비고']}
              rows={[
                ['설비 PLC·HMI ↔ 수집 PC', 'PLC별 프로토콜(PLC 전용 프로토콜, OPC UA, Modbus TCP)을 HMI 어댑터로', '수집 PC가 폴링', '설비망(OT). 통신모듈 동시 세션 수 확인 필요'],
                ['수집 PC ↔ 수집 PC', 'PeerLink TCP heartbeat', '양방향', '중요 라인만. 두 PC 직결 또는 같은 스위치 권장'],
                ['수집 PC → MQTT 브로커', 'MQTT 3.1.1 over TLS, Sparkplug B, QoS 1', '바깥 방향만', '브로커 확인 후에만 로컬 스풀 삭제'],
                ['브로커 → 수신·저장', 'Sparkplug B 구독', '본사 내부', '수신 규약은 별도 문서'],
                ['트레이 앱 ↔ Supervisor', '명명된 파이프', 'PC 내부', '로그온 사용자만 허용, 원격 접근 거부']
              ]}
            />
          </Section>

          <Section id="software" eyebrow="Software" title="소프트웨어 구조" lede="실행 파일은 Historian.Collector.exe 하나입니다. Windows 서비스로 도는 Supervisor가 같은 파일을 콜렉터 모드로 자식 프로세스로 띄우고 감시합니다.">
            <div className="doc-pc">
              <div className="doc-pc__title"><b>수집 PC 한 대</b><span className="caption">PC 부팅 시 서비스 자동 시작</span></div>
              <div className="doc-proc-row">
                <div className="doc-proc doc-proc--svc">
                  <span className="doc-eyebrow">Windows 서비스</span>
                  <h3 className="doc-h3">Supervisor</h3>
                  <code className="doc-cmd">Historian.Collector.exe --mode supervisor</code>
                  <div className="doc-parts">{['워치독(재기동)', '역할 중재(Active/Standby)', 'PeerLink', '브로커 관찰·Active 표지', '무중단 설정 반영', '트레이 제어 파이프'].map((p) => <Pill key={p}>{p}</Pill>)}</div>
                </div>
                <div className="doc-proc">
                  <span className="doc-eyebrow">사용자 세션</span>
                  <h3 className="doc-h3">트레이 앱</h3>
                  <code className="doc-cmd">Historian.Collector.Tray.exe</code>
                  <div className="doc-parts">{['상태 아이콘', '상태 창', '시작·중지·재시작', '설정·시험 적용'].map((p) => <Pill key={p}>{p}</Pill>)}</div>
                  <span className="caption">트레이를 닫아도 수집은 계속됩니다.</span>
                </div>
              </div>
              <div className="doc-proc">
                <span className="doc-eyebrow">자식 프로세스 · 명명된 파이프로 1초 heartbeat</span>
                <h3 className="doc-h3">콜렉터</h3>
                <code className="doc-cmd">Historian.Collector.exe --mode collector --role Standalone|Standby</code>
                <div className="doc-pipe" aria-label="콜렉터 내부 처리 순서">
                  {['HMI 어댑터', '예외 필터', '압축(AnalogSlow)', 'SQLite 스풀', 'Sparkplug 발행'].map((s, i) => (
                    <span key={s} className="doc-pipe__step">{i > 0 && <span className="doc-pipe__arrow" aria-hidden="true">→</span>}<Pill tone="accent">{s}</Pill></span>
                  ))}
                </div>
              </div>
            </div>
            <Table
              head={['프로젝트', '역할', '바깥 의존성']}
              rows={[
                ['Collector.Core', '도메인 모델, 인터페이스, 예외 필터, 압축, 역할 판정 규칙, 건강 상태 판정', '없음'],
                ['Collector.Hmi', 'HMI 어댑터. 시뮬레이터(Fake)가 들어 있고, PLC별 어댑터가 추가될 자리', 'PLC 통신 라이브러리(어댑터별)'],
                ['Collector.Hmi.Demo', '이 PC의 CPU·메모리·디스크 지표를 태그로 읽는 데모 어댑터', '없음'],
                ['Collector.Config', '태그마스터 로더, 카테고리 프리셋 적용, 검증, 활성/대기 파일 교체', '없음'],
                ['Collector.Spool', 'SQLite(WAL) 스풀. Priority/Normal 큐, 확인 후 삭제, 용량 정책, 손상 격리', 'SQLite 드라이버'],
                ['Collector.Messaging', 'MQTT 연결·재연결, NBIRTH/NDATA/NDEATH, bdSeq·seq 관리', 'MQTT 클라이언트, Protocol Buffers'],
                ['Collector.Supervisor', '워치독, PeerLink, 브로커 관찰, 역할 관리, 무중단 설정 반영, 제어 파이프', 'MQTT 클라이언트'],
                ['Collector.Host', '실행 파일(두 모드), 파이프라인 조립, 자체 지표', '구조화 로그, .NET 호스팅'],
                ['Collector.Tray', '트레이 앱(.NET 데스크톱)', '없음']
              ]}
            />
            <p className="caption">의존 방향은 Host → (Supervisor, Messaging, Spool, Config, Hmi) → Core입니다. Core는 아무것도 참조하지 않으며, PLC·MQTT·SQLite 타입은 각 어댑터 프로젝트 밖으로 나가지 않습니다. 의존 라이브러리는 허용 라이선스(MIT·Apache-2.0·BSD 계열)만 씁니다.</p>
          </Section>

          <Section id="dataflow" eyebrow="Data flow" title="데이터 흐름" lede="공장의 여러 설비에서 끊임없이 생기는 값을 하나도 잃지 않고 본사에 기록하는 것이 콜렉터의 일입니다. 아래 그림은 그 과정을 단계별로 보여 줍니다.">
            <DataFlow />
            <h3 className="doc-h3">단계별 처리</h3>
            <Steps1
              items={[
                ['폴링', 'HMI 어댑터가 활성 태그 전체를 읽습니다(기본 1초). 시각은 PLC 시각, 없으면 콜렉터가 읽은 UTC 시각이며 이후 어디서도 바뀌지 않습니다.'],
                ['현재값 갱신', '필터와 무관하게 태그별 최신값을 보관합니다. 세션을 시작할 때 NBIRTH에 전체 현재값으로 실립니다.'],
                ['예외 필터', '마지막으로 발행한 값과 비교해 deadband를 넘거나, heartbeat 시간이 지났거나, 품질이 바뀌었을 때만 통과시킵니다. Digital·Alarm은 값이 바뀌면, Counter는 1단위 이상 늘거나 줄면 통과합니다.'],
                ['압축', 'AnalogSlow만 Swinging Door 계열로 압축합니다. 보관점 사이를 직선으로 이으면 버린 모든 점과의 오차가 CompressionValue 이하입니다.'],
                ['스풀 적재', '사이클 단위로 트랜잭션 1회에 SQLite에 씁니다. Lossless 태그와 Bad 품질은 Priority 큐, Analog는 Normal 큐로 갑니다.'],
                ['발행', '별도 루프가 Priority부터 꺼내 Sparkplug NDATA로 보내고, 브로커 PUBACK을 받으면 스풀에서 지웁니다. 받지 못하면 남겨 두었다가 재연결 후 다시 보냅니다.']
              ]}
            />
            <Table
              head={['카테고리', 'Deadband', '압축', 'Heartbeat', '무손실', '큐']}
              num={[1, 3]}
              rows={[
                ['AnalogSlow', '1.0 %', '1.5 × deadband', '300 s', '아니오', 'Normal'],
                ['AnalogFast', '0.3 %', '미적용', '90 s', '아니오', 'Normal'],
                ['Digital', '변화 즉시', '미적용', '600 s', '예', 'Priority'],
                ['Counter', '+1 단위', '미적용', '없음', '예', 'Priority'],
                ['Alarm', '변화 즉시', '미적용', '없음', '예', 'Priority']
              ]}
            />
            <p className="caption">프리셋(설정 기본값)은 태그마스터 파일의 categoryPresets에 있으며 태그마다 덮어쓸 수 있습니다. Percent deadband는 계측 범위(EuMin~EuMax) 대비이고, 범위가 없으면 마지막 발행값 대비입니다. 값은 파일럿 운영에서 조정합니다.</p>
          </Section>

          <Section id="reliability" eyebrow="Reliability" title="통신 신뢰성" lede="각 항목은 설계 목표입니다. 개발 시험 환경의 결과는 외부 검증 전이라 이 문서에 수치로 옮기지 않았습니다.">
            <Cards
              items={[
                ['저장 후 전송', '값은 먼저 로컬 디스크에 쓰고, 브로커가 받았다고 확인한 뒤에만 지웁니다. 브로커나 WAN이 끊겨도 수집은 멈추지 않고 디스크에 쌓입니다.', '단절 동안 유실·중복 없음'],
                ['크래시에도 보존', 'SQLite WAL과 배치 단위 트랜잭션을 씁니다. 적재 도중 프로세스가 죽어도 커밋된 배치는 남고, 반쯤 들어간 배치는 생기지 않습니다.', '강제 종료 뒤 커밋분 전부 보존'],
                ['데이터 등급별 보호', 'Priority(Alarm·Digital·Counter·Bad)는 용량을 넘어도 버리지 않고 알람만 켭니다. Normal(Analog)은 한도를 넘으면 오래된 것부터 버리고 그 건수를 기록합니다.', '쌓인 순서대로 빠짐없이 전송'],
                ['시각과 순서', '원본 시각은 재전송해도 바뀌지 않습니다. 늦게 보낸 값에는 is_historical 표시가 붙습니다. Priority를 먼저 보내므로 백로그 재전송 때는 도착 순서가 바뀔 수 있어, 수신측은 시각 기준으로 정렬합니다.'],
                ['세션 무결성', 'Sparkplug의 bdSeq·seq를 직접 관리합니다. 콜렉터가 비정상 종료하면 브로커가 유언 메시지(NDEATH)를 대신 보내고, 다시 연결되면 NBIRTH로 전체값을 맞춘 뒤 백로그를 보냅니다.'],
                ['두절과 무변화 구분', 'PLC 통신이 끊기면 모든 태그를 Bad로 한 번 기록하고, 두절 동안 같은 값을 되풀이하지 않습니다. 복구되면 deadband와 무관하게 즉시 Good 값을 보냅니다.', 'Good → Bad 1회 → Good']
              ]}
            />
            <div className="doc-note">전달 보장은 "최소 한 번"입니다. 브로커 확인 응답이 유실되거나 승격 백필이 이전 Active의 전송 구간과 겹치면 같은 값이 두 번 갈 수 있으므로, 수신측은 (메트릭, 시각, 값)으로 중복을 흡수합니다. 보안 측면에서는 브로커 TLS를 쓰고, 인증서 만료 30일 전부터 경고합니다.</div>
          </Section>

          <Section id="failures" eyebrow="Failure handling" title="장애 시 동작" lede="장애마다 무엇으로 알아차리고, 콜렉터가 무엇을 하며, 데이터에 어떤 결과가 남는지 정리했습니다. 설비 통신 관제 화면에서는 장애·중단이 긴급, 지연·경고가 주의로 보입니다.">
            <Table
              head={['장애', '감지', '동작', '데이터 결과']}
              rows={[
                ['PLC 통신 전체 두절', '어댑터가 전체 장애 예외', '전 태그 Bad 1회, 두절 동안 반복 없음, 복구 즉시 Good', '두절 구간이 Bad로 남음'],
                ['일부 태그 읽기 실패', '태그별 Bad 샘플', '그 태그만 Bad, 나머지 정상 발행', '해당 태그만 공백 표시'],
                ['브로커·WAN 단절', '연결 끊김, 확인 응답 없음', '수집·적재 계속, 1→2→4…60초 간격 재연결, 복구 시 NBIRTH 후 Priority부터 백로그 전송', '무손실, 지연분 is_historical'],
                ['콜렉터 프로세스 비정상 종료', '프로세스 종료', '워치독이 점증 간격으로 재기동', '일반: 재기동 동안 미수집 / 중요: 연속 실패 시 Standby가 이어받음'],
                ['콜렉터 무응답(멈춤)', 'heartbeat 10초 없음', '강제 종료 후 재기동', '위와 같음'],
                ['Supervisor 서비스 중단', '서비스 복구 설정', '5·15·60초 뒤 서비스 재시작. 감독을 잃은 콜렉터는 30초 뒤 스스로 정상 종료', '고아 프로세스·스풀 이중 사용 없음'],
                ['중요 라인 Active PC 급정지', 'PeerLink 단절 + 브로커 Active 표지 소멸 + NDEATH', 'Standby 승격, 링버퍼(기본 60초)로 공백 백필', '공백은 백필로 보충'],
                ['PC 사이만 끊긴 네트워크 분리', 'PeerLink 단절, 브로커에는 Active 살아 있음', '승격 금지 + 알림', '이중 발행 없음'],
                ['분리 복구 직후 이중 Active', 'PeerLink로 상대도 Active 확인', '우선순위가 낮은 노드가 강등', '한쪽만 남음'],
                ['스풀 DB 손상', '열 때 무결성 검사', '파일 격리 후 새 스풀로 수집 계속, 긴급 알림', '격리 파일은 수동 복구 대상'],
                ['스풀 용량 초과', '건수·파일 크기 한도', 'Normal은 오래된 것부터 폐기·기록, Priority는 폐기 금지·알람', 'Analog 일부 유실 가능'],
                ['정전', '없음', '기본 설정은 프로세스 크래시에는 무손실, 정전 시 마지막 커밋 일부 유실 가능', 'UPS가 없으면 내구성 옵션 권장(미결)'],
                ['TLS 인증서 만료 임박', '연결 시 만료일 확인', '30일 전부터 저하(Degraded), 하루 한 번 경고', '없음']
              ]}
            />
            <h3 className="doc-h3">중요 라인 장애 전환 순서</h3>
            <ol className="doc-timeline">
              {[
                ['t = 0', 'A 급정지', '콜렉터와 Supervisor가 함께 멈춥니다.'],
                ['PeerTimeout 뒤', 'PeerLink 단절', 'B가 A의 heartbeat를 받지 못합니다(조건 ②).'],
                ['1.5 × keepalive 뒤', '브로커 확인', '브로커가 A의 Active 표지를 지우고 NDEATH를 보냅니다(조건 ①).'],
                ['판정 주기', 'B 승격', '두 조건이 모두 맞을 때만 승격합니다. 하나만 맞으면 승격하지 않고 알립니다.'],
                ['직후', 'NBIRTH·백필', '전체값 NBIRTH 후 링버퍼 구간을 지연 전송으로 채웁니다.']
              ].map(([w, b, t]) => (
                <li key={b}>
                  <span className="num caption">{w}</span>
                  <b>{b}</b>
                  <span>{t}</span>
                </li>
              ))}
            </ol>
            <div className="doc-note">전환 시간은 keepalive 설정이 좌우합니다. 브로커 확인이 keepalive의 1.5배 뒤에 오므로 기본값(콜렉터 keepalive 15초)이면 PC 급정지 후 약 22초가 걸리고, 중요 라인에서 콜렉터와 Supervisor의 keepalive를 5초로 낮추면 약 8~10초로 줄어듭니다(설정값으로 계산한 값). <Link to={link('SET-090', { node: 'PC-GMH-PT1-B' })}>설비 통신 관제</Link>에서 도장 1라인의 전환 기록(03:12)을 되돌려 볼 수 있습니다.</div>
          </Section>

          <Section id="change" eyebrow="Change procedure" title="설비 변경과 데이터 추가" lede="같은 PLC에서 태그를 늘리거나 바꾸는 일은 코드 수정 없이 태그마스터만 배포하면 됩니다. PLC나 HMI 기종이 바뀌어 통신 방식이 달라지면 HMI 어댑터가 새로 필요합니다.">
            <Table
              head={['변경 내용', '코드 수정', '할 일']}
              rows={[
                ['같은 PLC에 태그 추가·주소 변경', <Pill key="a">없음</Pill>, '태그마스터 배포(아래 절차)'],
                ['deadband·heartbeat·계측 범위 조정', <Pill key="b">없음</Pill>, '태그마스터 배포'],
                ['같은 기종 PLC를 라인에 추가', <Pill key="c">없음</Pill>, '태그마스터에 새 주소의 태그 추가'],
                ['폴링 주기·브로커 주소 변경', <Pill key="d">없음</Pill>, '트레이 설정 창에서 시험 적용 후 적용'],
                ['새 PLC 기종·새 통신 프로토콜', <Pill key="e" tone="accent">어댑터 신규</Pill>, <a key="f" href="#doc-adapter" onClick={(e) => { e.preventDefault(); go('adapter'); }}>HMI 어댑터 구현</a>],
                ['HMI 통신 라이브러리 버전 변경', <Pill key="g" tone="accent">어댑터 재검증</Pill>, '적합성 시험·파일럿 재실시']
              ]}
            />
            <h3 className="doc-h3">태그 추가 배포 절차</h3>
            <Steps1
              items={[
                ['태그마스터 작성', '원본(중앙 DB)에서 새 버전을 만듭니다. 태그마다 tagId, plcAddress, dataType, category, sparkplugMetric(공정/라인/설비/신호)을 넣고, 필요하면 deadband·heartbeat·계측 범위를 덮어씁니다.'],
                ['검증', '로더가 필드 오타, 중복 ID, 무손실 카테고리의 손실 설정, Sparkplug로 매핑할 수 없는 DataType을 거부하고, 발견한 오류를 한 번에 모두 보고합니다.'],
                ['시험 적용', '트레이의 "시험 적용"은 PLC 세션 없이 새 콜렉터를 띄워 헬스체크만 하고 전환하지 않습니다. 운영 중인 프로세스에는 영향이 없습니다.'],
                ['배포', '라인 PC의 config/tagmaster.pending.json에 놓습니다. 중요 라인은 두 PC 모두에 놓습니다.'],
                ['자동 무중단 전환', 'Supervisor가 5초마다 확인해 프로세스를 통째로 교체합니다. 일반 라인은 새 프로세스를 준비한 뒤 구 프로세스를 내리고 승격하며, 단절 구간을 Bad로 기록합니다(실PLC는 초기화 시간만큼 늘어남). 중요 라인은 Standby를 먼저 교체하고 Active를 넘겨받아 공백이 없게 하는 것이 목표입니다.'],
                ['확인', '트레이 상태 창의 설정 버전, 새 NBIRTH에 실린 추가 메트릭, config/history에 보관된 이전 버전을 확인합니다.']
              ]}
            />
            <pre className="doc-code" aria-label="태그마스터 항목 예(가상)"><code>{TAGMASTER}</code></pre>
            <div className="doc-note">헬스체크에 실패하면 새 프로세스만 정리되고 기존 프로세스는 계속 발행합니다. 전환 뒤 30초 안정화 관찰에서 문제가 생기면 이전 프로세스가 이미 내려가 자동 롤백은 되지 않습니다. 이때는 알림을 확인하고 config/history의 이전 버전을 다시 대기 파일로 배포합니다.</div>
          </Section>

          <Section id="adapter" eyebrow="HMI adapter" title="HMI 어댑터 구현" lede="PLC 기종마다 통신 방식이 달라도, 어댑터가 아래 계약만 지키면 필터·스풀·발행·이중화는 그대로 씁니다. AI 코드 생성 도구에 맡기는 범위를 어댑터 하나로 좁히고, 같은 시험으로 모든 어댑터를 검증합니다.">
            <pre className="doc-code" aria-label="IHmiReader 인터페이스"><code>{CODE}</code></pre>
            <div className="doc-grid2">
              <div className="doc-card">
                <h3 className="doc-h3">어댑터가 지킬 규칙</h3>
                <Checks items={['PLC 라이브러리 타입을 어댑터 밖으로 노출하지 않는다', '시각은 UTC. PLC 시각이 없으면 읽은 시각을 쓴다', '값 타입: Analog는 실수, Counter는 정수, Digital·Alarm은 bool', '폴링 한 번이 폴링 주기 안에 끝나도록 블록 단위로 읽는다', '재연결은 어댑터 안에서, 실패를 삼키지 말고 Bad·예외로 드러낸다', '취소 토큰을 지키고, 연결·핸들을 해제한다', '통신모듈 동시 세션 수를 문서로 남긴다(무중단 전환 방식 결정)']} />
              </div>
              <div className="doc-card">
                <h3 className="doc-h3">AI 도구에 줄 자료</h3>
                <Checks items={['위 계약과 규칙, 기존 어댑터 예시(Fake·SystemMetrics)', 'PLC 프로토콜 사양서 또는 제조사 라이브러리 문서', '주소 체계(디바이스·워드·비트)와 DataType 대응표', '대상 라인의 샘플 태그 목록', '통신모듈 사양(동시 세션, 최대 블록 크기, 응답 시간)', '사내 보안 요건(접근 계정, 허용 포트)']} />
              </div>
            </div>
            <h3 className="doc-h3">개발·승인 절차</h3>
            <Steps1
              items={[
                ['자료 수집', '대상 PLC 기종의 사양, 라이브러리, 샘플 태그, 통신모듈 제약을 모읍니다.'],
                ['어댑터 생성', '계약·규칙·자료를 주고 Collector.Hmi.<기종> 프로젝트로 어댑터와 단위 시험을 만들게 합니다. 주소 파서, 블록 읽기, 타입 변환, 재연결을 포함합니다.'],
                ['공통 적합성 시험', '모든 어댑터가 같은 시험을 통과해야 합니다: 초기화 1회 제약, 개별 실패는 Bad, 전체 장애만 예외, UTC 시각, 취소, 해제.'],
                ['실측 시험', 'PLC 시뮬레이터나 시험용 PLC에서 주소별 값을 대조하고, 케이블 분리·PLC 정지·응답 지연을 일부러 일으켜 동작을 확인합니다. 읽기 소요 시간을 폴링 주기와 비교합니다.'],
                ['사람 검토', '개발자가 예외 처리, 자원 해제, 보안, 라이선스를 검토합니다. AI가 만든 코드도 같은 기준으로 승인합니다.'],
                ['파일럿 병행 운영', '파일럿 라인에서 기존 시스템과 함께 돌리며 값을 비교하고 deadband를 조정합니다.'],
                ['등록·배포', 'Hmi:Provider 설정 이름으로 어댑터를 등록하고, 해당 기종을 쓰는 라인에 배포합니다.']
              ]}
            />
            <Table
              head={['어댑터', '상태', '비고']}
              rows={[
                ['Fake', <Pill key="a">구현</Pill>, '사인파·계단·카운터·알람 생성, 통신 두절 주입. 시험용'],
                ['SystemMetrics', <Pill key="b">구현</Pill>, 'PC의 CPU·메모리·디스크·네트워크를 태그로 읽는 데모'],
                ['기존 HMI 통신 라이브러리', <Pill key="c" tone="accent">대기</Pill>, '제조사 문서 확인 필요. 구형 런타임 전용이면 별도 어댑터 프로세스로 격리'],
                ['PLC 기종별 어댑터(PLC 전용 프로토콜, OPC UA, Modbus TCP)', <Pill key="d" tone="accent">구현 예정</Pill>, '라인별 실제 기종 목록으로 우선순위 결정']
              ]}
            />
            <div className="doc-note">권장 순서: 기종별 어댑터를 만들기 전에 공통 적합성 시험 묶음을 먼저 만듭니다. 지금은 시뮬레이터 어댑터용 시험만 있습니다. 이를 계약 시험으로 일반화하면 어떤 기종 어댑터든 같은 기준으로 합격 여부를 판단할 수 있습니다.</div>
          </Section>

          <Section id="operation" eyebrow="Operation" title="운영과 감시" lede="현장에서는 트레이 앱으로, 본사에서는 브로커로 들어오는 자체 지표로 상태를 봅니다.">
            <Cards
              items={[
                ['현장: 트레이 앱', '아이콘으로 정상·저하·심각과 중지(연결 안 됨)를 구분해 보여 줍니다. 로그온한 사용자는 시작·중지·재시작과 설정 적용을 할 수 있고, 모든 명령은 사용자명과 함께 기록됩니다. 수동 중지한 콜렉터는 워치독이 되살리지 않지만 PC를 재부팅하면 자동으로 다시 시작합니다.'],
                ['본사: 자체 지표', <>_supervisor/ 묶음으로 발행합니다: 발행 중인 PC(node_id), 역할, 건강 상태, 설정 버전, 마지막 PLC 응답, 스풀 대기 건수와 크기, 재연결 횟수, 인증서 잔여일, 마지막 장애 전환 시각. 상태가 바뀌면 즉시, 평소에는 30초마다 보냅니다. 이 지표를 <Link to={link('SET-090')}>설비 통신 관제</Link>가 보여 줍니다.</>],
                ['로그', 'JSON 구조화 로그 파일(logs/collector-날짜.json)에 Supervisor와 콜렉터가 모드·인스턴스·프로세스 번호를 붙여 함께 씁니다. 역할 전환, 배포 단계, 승격 차단은 항상 로그와 지표 이벤트로 남습니다.'],
                ['설치', '설치 스크립트가 Supervisor 서비스를 지연 자동 시작으로 등록하고, 서비스 복구(5·15·60초 재시작)와 트레이 자동 실행을 설정합니다. 관리자 권한으로 실행합니다.']
              ]}
            />
          </Section>

          <Section id="status" eyebrow="Status" title="남은 일" lede="설계 목표와 검증 계획입니다. 실제 브로커·PLC와 현장 환경에서 확인하기 전에는 성능·무손실 수치를 약속하지 않습니다.">
            <div className="doc-grid2">
              <div className="doc-card">
                <h3 className="doc-h3">검증할 설계 목표</h3>
                <Checks items={['브로커 단절 뒤 무손실·순서 유지', 'PLC 두절 시 Bad 1회, 반복 기록 없음', '프로세스 비정상 종료 뒤 빠른 재기동', '중요 라인 급정지 승격, 분리 시 이중 Active 없음', '태그 추가 무중단 배포(중요 라인 공백 없음, 일반 라인 단절 기록)', '압축 보간 오차 ≤ CompressionValue', '장시간 가동 시 메모리 증가 없음']} />
              </div>
              <div className="doc-card">
                <h3 className="doc-h3">남은 일</h3>
                <Checks open items={['PLC별 HMI 어댑터 구현과 공통 적합성 시험', '실제 MQTT 브로커 검증(retained·LWT·ACL·TLS)', '72시간 연속 가동', 'PLC 통신모듈 동시 세션 수 확인', '현장 UPS 유무와 스풀 내구성 설정', '라인당 태그 수에 따른 스풀 용량 산정', '수신측(InfluxDB)과 통합 검증', 'QoS·CleanSession 설정의 Sparkplug 수신측 호환 확인']} />
              </div>
            </div>
            <p className="caption">이 문서는 다른 세션에서 만든 설계 문서 아티팩트를 시연용으로 옮긴 것입니다. 제품·회사 이름과 외부 검증되지 않은 측정치는 옮기지 않았습니다.</p>
          </Section>
        </article>
      </div>
    </ScreenLayout>
  );
}
