// Diagrams of the collector design document (SET-100). Colors come from tokens through CSS
// classes; the accent is the action color, status colors appear only on status marks.

/** Head office, WAN and three kinds of plant: redundant, single PC, the rest. */
export function TopologyDiagram() {
  return (
    <svg className="doc-svg" viewBox="0 0 960 600" role="img" aria-label="본사 브로커와 수신 시스템, 사내 WAN, 사업장별 수집 PC와 설비의 연결 구성도">
      <defs>
        <marker id="doc-ah" viewBox="0 0 10 10" refX={9} refY={5} markerWidth={7} markerHeight={7} orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" className="doc-head" />
        </marker>
        <marker id="doc-am" viewBox="0 0 10 10" refX={9} refY={5} markerWidth={7} markerHeight={7} orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" className="doc-head doc-head--muted" />
        </marker>
      </defs>
      <rect x={10} y={12} width={940} height={140} rx={10} className="doc-zone" />
      <text x={26} y={34} className="doc-t-zone">본사 데이터센터</text>
      <rect x={70} y={50} width={240} height={84} rx={8} className="doc-box doc-box--accent" />
      <text x={90} y={78} className="doc-t-b">MQTT 브로커</text>
      <text x={90} y={98} className="doc-t-m">Sparkplug B · 클러스터</text>
      <text x={90} y={117} className="doc-t-mono">TLS 8883 · QoS 1</text>
      <rect x={360} y={50} width={240} height={84} rx={8} className="doc-box" />
      <text x={380} y={78} className="doc-t-b">수신·저장</text>
      <text x={380} y={98} className="doc-t-m">InfluxDB(시계열) · PostgreSQL</text>
      <text x={380} y={117} className="doc-t-mono">수신 규약 별도</text>
      <rect x={650} y={50} width={240} height={84} rx={8} className="doc-box" />
      <text x={670} y={78} className="doc-t-b">관제·분석</text>
      <text x={670} y={98} className="doc-t-m">설비 통신 관제, 대시보드, 알림</text>
      <text x={670} y={117} className="doc-t-mono">이 솔루션</text>
      <path d="M310,92 L356,92" className="doc-flow" markerEnd="url(#doc-ah)" />
      <path d="M600,92 L646,92" className="doc-flow" markerEnd="url(#doc-ah)" />

      <rect x={10} y={168} width={940} height={56} rx={8} className="doc-zone doc-zone--band" />
      <text x={26} y={190} className="doc-t-zone">사내 WAN</text>
      <text x={26} y={210} className="doc-t-m">MQTT over TLS · 수집 PC → 브로커 방향만(공장 방화벽 인바운드 불필요)</text>
      <path d="M190,168 L190,138" className="doc-flow" markerEnd="url(#doc-ah)" />

      <rect x={14} y={240} width={306} height={348} rx={10} className="doc-zone" />
      <text x={30} y={262} className="doc-t-b">사업장 A · 중요 라인</text>
      <text x={30} y={280} className="doc-t-m">PC 2대 Hot-Standby</text>
      <rect x={32} y={296} width={124} height={76} rx={8} className="doc-box doc-box--accent" />
      <text x={46} y={320} className="doc-t-b">수집 PC A</text>
      <text x={46} y={340} className="doc-t-acc">Active · 발행</text>
      <text x={46} y={358} className="doc-t-mono">Supervisor+콜렉터</text>
      <rect x={178} y={296} width={124} height={76} rx={8} className="doc-box" />
      <text x={192} y={320} className="doc-t-b">수집 PC B</text>
      <text x={192} y={340} className="doc-t-mono">Standby · 대기</text>
      <text x={192} y={358} className="doc-t-mono">폴링·링버퍼</text>
      <path d="M156,334 L178,334" className="doc-peer" />
      <text x={110} y={392} className="doc-t-m">PC 간 heartbeat(PeerLink)</text>
      <path d="M94,296 L94,226" className="doc-flow" markerEnd="url(#doc-ah)" />
      <path d="M240,296 L240,226" className="doc-flow doc-flow--dash" markerEnd="url(#doc-am)" />
      <text x={246} y={286} className="doc-t-mono">승격 시</text>
      <rect x={26} y={420} width={282} height={156} rx={8} className="doc-zone doc-zone--ot" />
      <text x={40} y={440} className="doc-t-zone">설비망 (OT)</text>
      {[['PLC', '라인 1'], ['PLC', '라인 2'], ['HMI', '설비 패널']].map(([a, b], i) => (
        <g key={b}>
          <rect x={40 + i * 87} y={492} width={80} height={58} rx={6} className="doc-box" />
          <text x={56 + i * 87} y={516} className="doc-t-b">{a}</text>
          <text x={56 + i * 87} y={536} className="doc-t-m">{b}</text>
        </g>
      ))}
      <path d="M94,492 L94,376" className="doc-flow" markerEnd="url(#doc-ah)" />
      <path d="M240,492 L240,376" className="doc-flow" markerEnd="url(#doc-ah)" />
      <text x={100} y={466} className="doc-t-mono">두 PC 모두 폴링</text>

      <rect x={330} y={240} width={300} height={348} rx={10} className="doc-zone" />
      <text x={346} y={262} className="doc-t-b">사업장 B · 일반 라인</text>
      <text x={346} y={280} className="doc-t-m">PC 1대 · 워치독 · 무중단 교체</text>
      <rect x={412} y={296} width={136} height={76} rx={8} className="doc-box doc-box--accent" />
      <text x={426} y={320} className="doc-t-b">수집 PC</text>
      <text x={426} y={340} className="doc-t-acc">단독 · 발행</text>
      <text x={426} y={358} className="doc-t-mono">Supervisor+콜렉터</text>
      <path d="M480,296 L480,226" className="doc-flow" markerEnd="url(#doc-ah)" />
      <rect x={342} y={420} width={276} height={156} rx={8} className="doc-zone doc-zone--ot" />
      <text x={356} y={440} className="doc-t-zone">설비망 (OT)</text>
      {['프레스', '컨베이어', '유틸리티'].map((b, i) => (
        <g key={b}>
          <rect x={354 + i * 87} y={492} width={80} height={58} rx={6} className="doc-box" />
          <text x={370 + i * 87} y={516} className="doc-t-b">PLC</text>
          <text x={370 + i * 87} y={536} className="doc-t-m">{b}</text>
        </g>
      ))}
      <path d="M480,492 L480,376" className="doc-flow" markerEnd="url(#doc-ah)" />
      <text x={486} y={466} className="doc-t-mono">폴링 1 s</text>

      <rect x={640} y={240} width={306} height={348} rx={10} className="doc-zone" />
      <text x={656} y={262} className="doc-t-b">그 밖의 라인</text>
      <text x={656} y={280} className="doc-t-m">라인마다 같은 구성 반복</text>
      <rect x={724} y={296} width={140} height={76} rx={8} className="doc-box doc-box--dim" />
      <text x={738} y={320} className="doc-t-b">수집 PC</text>
      <text x={738} y={340} className="doc-t-mono">1대 또는 2대</text>
      <text x={738} y={358} className="doc-t-mono">설정으로 선택</text>
      <path d="M794,296 L794,226" className="doc-flow doc-flow--dash" markerEnd="url(#doc-am)" />
      <rect x={652} y={420} width={282} height={156} rx={8} className="doc-zone doc-zone--ot" />
      {['PLC', 'PLC', 'HMI'].map((b, i) => (
        <g key={i}>
          <rect x={666 + i * 87} y={492} width={80} height={58} rx={6} className="doc-box doc-box--dim" />
          <text x={682 + i * 87} y={526} className="doc-t-m">{b}</text>
        </g>
      ))}
      <path d="M794,492 L794,376" className="doc-flow doc-flow--dash" markerEnd="url(#doc-am)" />
    </svg>
  );
}

// ---------- data flow: one fixed drawing, each scene highlights its stages ----------

export type Stage = 'eq' | 'ad' | 'fi' | 'co' | 'sp' | 'out' | 'br' | 'sb';
export interface FlowScene {
  chip: string;
  title: string;
  text: string;
  focus: Stage[];
  /** Broker link cut (spool fills). */
  cut?: boolean;
  /** Backlog going out after the link is back. */
  backlog?: boolean;
  /** First machine unreadable (quality Bad). */
  bad?: boolean;
  /** PC A stopped and B took over. */
  failover?: boolean;
}

export const FLOW_SCENES: FlowScene[] = [
  { chip: '설비', title: '여러 설비가 동시에 값을 만듭니다', focus: ['eq'], text: '프레스 유압, 가열로 온도, 컨베이어 운전 상태, 생산 수량, 설비 알람처럼 설비마다 종류가 다른 값이 쉬지 않고 바뀝니다. 콜렉터의 일은 이 값을 하나도 잃지 않고 본사까지 기록하는 것입니다.' },
  { chip: '폴링', title: '콜렉터가 주기적으로 모든 설비를 읽습니다', focus: ['eq', 'ad', 'sb'], text: 'HMI 어댑터가 정해진 주기(기본 1초)로 모든 설비의 값을 한 번에 읽습니다. 중요 라인에서는 대기 PC(B)도 같은 값을 읽어 최근 값을 링버퍼에 보관합니다.' },
  { chip: '필터', title: '의미 있게 바뀐 값만 골라냅니다', focus: ['fi'], text: '예외 필터가 마지막으로 보낸 값과 비교해 기준 이상 바뀐 값만 통과시킵니다. 알람·디지털·카운터는 바뀌면 반드시 통과합니다. 여기서 줄어든 값은 유실이 아니라 "변화 없음"입니다.' },
  { chip: '압축', title: '천천히 변하는 값은 한 번 더 줄입니다', focus: ['co'], text: '가열로 온도처럼 완만하게 변하는 값은 압축합니다. 남긴 점을 직선으로 이으면 버린 점과의 오차가 정해진 한도 이하로 유지되므로, 추세는 그대로 남고 전송량만 줄어듭니다.' },
  { chip: '스풀', title: '보내기 전에 먼저 디스크에 기록합니다', focus: ['sp'], text: '통과한 값은 네트워크로 바로 보내지 않고 PC 디스크의 스풀에 먼저 씁니다. 알람·디지털·카운터와 통신 이상은 Priority 칸, 아날로그는 Normal 칸에 쌓이며 Priority는 어떤 경우에도 버리지 않습니다.' },
  { chip: '전송·확인', title: '브로커가 받았다고 확인한 뒤에만 지웁니다', focus: ['out', 'br'], text: '연결되면 먼저 전체 현재값(NBIRTH)을 보내고, 이후 Priority부터 차례로 보냅니다. 브로커의 확인(PUBACK)이 돌아와야 스풀에서 지웁니다. 확인이 없으면 다시 보냅니다.' },
  { chip: '단절', title: '네트워크가 끊겨도 수집과 기록은 계속됩니다', focus: ['sp'], cut: true, text: '브로커나 사내 WAN이 끊기면 전송만 멈춥니다. 설비 읽기와 디스크 기록은 그대로 계속되고, 확인받지 못한 값은 지우지 않으므로 스풀에 차곡차곡 쌓입니다.' },
  { chip: '복구', title: '복구되면 쌓인 값을 차례로 내보냅니다', focus: ['out', 'br'], backlog: true, text: '다시 연결되면 NBIRTH로 현재 상태부터 맞추고, 쌓인 값을 Priority부터 내보냅니다. 늦게 가는 값에는 지연 전송 표시(is_historical)가 붙고 원래 발생 시각은 바뀌지 않습니다.' },
  { chip: 'PLC 두절', title: '설비 통신이 끊기면 Bad를 한 번만 기록합니다', focus: ['eq', 'fi'], bad: true, text: '프레스 PLC를 읽지 못하면 이전 값을 반복하지 않고 품질 Bad를 한 번 기록합니다. 통신이 돌아오면 바로 정상 값을 보내므로, 끊긴 구간이 데이터에 정확히 남습니다.' },
  { chip: '장애 전환', title: '수집 PC가 멈추면 대기 PC가 이어받습니다', focus: ['sb', 'br'], failover: true, text: 'A가 멈추면 브로커가 A의 종료(NDEATH)를 알립니다. B는 PC 간 연결이 끊기고 브로커에서도 종료가 확인될 때만 승격하며, 링버퍼에 있던 값을 지연 전송으로 채워 그 사이 공백을 메웁니다.' },
  { chip: '정리', title: '여러 설비의 값을 잃지 않고 기록하는 구성', focus: ['eq', 'ad', 'fi', 'co', 'sp', 'out', 'br', 'sb'], failover: true, text: '설비마다 읽고, 바뀐 값만 고르고, 디스크에 먼저 쓰고, 확인받은 뒤 지웁니다. 네트워크·설비·PC 중 어느 곳이 멈춰도 값은 디스크와 대기 PC에 남아 결국 본사에 기록됩니다.' }
];

const MACHINES = ['프레스 PLC · 유압', '가열로 PLC · 노 온도', '컨베이어 PLC · 운전', '포장기 PLC · 생산 수량', '설비 알람 · 과열', '유틸리티 HMI · 냉각수'];
const STAGES: { id: Stage; x: number; label: string; sub: string }[] = [
  { id: 'ad', x: 230, label: 'HMI 어댑터', sub: '폴링 1 s' },
  { id: 'fi', x: 360, label: '예외 필터', sub: 'deadband 비교' },
  { id: 'co', x: 490, label: '압축', sub: 'AnalogSlow만' },
  { id: 'sp', x: 620, label: 'SQLite 스풀', sub: 'Priority·Normal' },
  { id: 'out', x: 750, label: 'Sparkplug 발행', sub: 'PUBACK 후 삭제' }
];

export function FlowDiagram({ scene }: { scene: FlowScene }) {
  const on = (s: Stage) => scene.focus.includes(s);
  const y = 70;
  return (
    <svg className="doc-svg" viewBox="0 0 960 360" role="img" aria-label={`데이터 흐름 단계: ${scene.title}`}>
      <defs>
        <marker id="doc-fh" viewBox="0 0 10 10" refX={9} refY={5} markerWidth={7} markerHeight={7} orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" className="doc-head" />
        </marker>
      </defs>
      <rect x={210} y={y - 40} width={660} height={160} rx={10} className={`doc-zone${scene.failover ? ' doc-zone--off' : ''}`} />
      <text x={226} y={y - 18} className="doc-t-zone">수집 PC A {scene.failover ? '· 멈춤' : '· Active'}</text>
      {MACHINES.map((m, i) => (
        <g key={m}>
          <rect x={14} y={20 + i * 52} width={170} height={42} rx={6} className={`doc-box${on('eq') ? ' doc-box--on' : ''}`} />
          <text x={26} y={46 + i * 52} className="doc-t-m">{m}</text>
          {scene.bad && i === 0 && <polygon className="doc-mark doc-mark--critical" points={`${170},${28} ${178},${36} ${170},${44} ${162},${36}`} />}
          <path d={`M184,${41 + i * 52} L224,${y + 40}`} className={`doc-flow doc-flow--thin${scene.bad && i === 0 ? ' doc-flow--dash' : ''}`} />
        </g>
      ))}
      {scene.bad && <text x={26} y={16} className="doc-t-acc">프레스 PLC: 품질 Bad 1회 기록</text>}
      {STAGES.map((s, i) => (
        <g key={s.id}>
          <rect x={s.x} y={y} width={112} height={80} rx={8} className={`doc-box${on(s.id) ? ' doc-box--on' : ''}${scene.failover && s.id !== 'sp' ? ' doc-box--dim' : ''}`} />
          <text x={s.x + 10} y={y + 30} className="doc-t-b">{s.label}</text>
          <text x={s.x + 10} y={y + 52} className="doc-t-mono">{s.sub}</text>
          {i < STAGES.length - 1 && <path d={`M${s.x + 112},${y + 40} L${STAGES[i + 1].x - 4},${y + 40}`} className="doc-flow" markerEnd="url(#doc-fh)" />}
        </g>
      ))}
      {scene.cut || scene.backlog ? (
        <text x={600} y={y + 104} className="doc-t-acc">{scene.cut ? '미전송 값이 쌓임(지우지 않음)' : 'Priority부터 지연 전송'}</text>
      ) : null}
      <rect x={890 - 4} y={y - 6} width={66} height={92} rx={8} className={`doc-box doc-box--accent${on('br') ? ' doc-box--on' : ''}`} />
      <text x={896} y={y + 30} className="doc-t-b">MQTT</text>
      <text x={896} y={y + 50} className="doc-t-b">브로커</text>
      <path d={`M862,${y + 40} L882,${y + 40}`} className={`doc-flow${scene.cut ? ' doc-flow--dash doc-flow--cut' : ''}`} markerEnd="url(#doc-fh)" />
      {scene.cut && <text x={846} y={y + 108} className="doc-t-acc">연결 끊김</text>}

      <rect x={210} y={230} width={660} height={110} rx={10} className={`doc-zone${on('sb') ? ' doc-zone--on' : ''}`} />
      <text x={226} y={252} className="doc-t-zone">수집 PC B {scene.failover ? '· Standby → Active 승격' : '· Standby'}</text>
      <rect x={230} y={266} width={112} height={60} rx={8} className={`doc-box${on('sb') ? ' doc-box--on' : ''}`} />
      <text x={240} y={292} className="doc-t-b">HMI 어댑터</text>
      <text x={240} y={312} className="doc-t-mono">같은 값 폴링</text>
      <rect x={360} y={266} width={160} height={60} rx={8} className={`doc-box${on('sb') ? ' doc-box--on' : ''}`} />
      <text x={370} y={292} className="doc-t-b">링버퍼</text>
      <text x={370} y={312} className="doc-t-mono">최근 값 보관(기본 60초)</text>
      <path d="M342,296 L356,296" className="doc-flow" markerEnd="url(#doc-fh)" />
      <path d={`M520,296 L${scene.failover ? 912 : 540},296${scene.failover ? ` L912,${y + 90}` : ''}`} className={`doc-flow${scene.failover ? '' : ' doc-flow--dash'}`} markerEnd="url(#doc-fh)" />
      <text x={560} y={290} className="doc-t-mono">{scene.failover ? '승격 후 NBIRTH · 링버퍼 백필' : '발행하지 않음(대기)'}</text>
      <path d="M286,190 L286,262" className="doc-peer" />
      <text x={296} y={214} className="doc-t-mono">PC 간 heartbeat{scene.failover ? ' 끊김' : ''}</text>
    </svg>
  );
}
