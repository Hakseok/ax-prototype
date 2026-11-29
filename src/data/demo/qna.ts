// Question answering over the demo plant (D-83, DMO-130). A deterministic rule router reads the
// question, calls the same calculation functions the DMO screens use (tool calls listed with their
// system), and builds the answer only from those results: sentences, an evidence table and links to
// the screens that show the numbers. Questions outside the connected data (stock price, weather …)
// are declined with the supported scope. No language model is involved, so the engine is labelled
// "규칙 해석기 (가상 엔진)". Same question, same data → same answer.
import { DEMO, DEMO_STATE_LABEL, STOCK_LOW_KG, evaluateArea, minuteIndex, tagById, valuesAt, type DemoState } from '../demoPlant';
import { NOW, MINUTE } from '../time';
import { CFG, DAYS, DEF_TYPES, FM, PKEYS, TARGETS, factorFinding, factorRank, fmt, goldenFinding, hm, lotSummary, md, mdhm, oeeLosses, peakDay, productName, type Lot, type TargetKey } from './analytics';
import { mean, quantile, sum } from './stats';
import { minuteValues, restartPeaks, weighBatches, type DemoContext, type Sys, type ToolCall } from './investigate';

export const QNA_ENGINE = '규칙 해석기 (가상 엔진)';

export interface QnaLink {
  label: string;
  to: string;
  params?: Record<string, string>;
  sys: Sys;
}
export interface QnaAnswer {
  intent: string;
  paras: string[];
  tools: ToolCall[];
  table?: { columns: string[]; rows: string[][] };
  links: QnaLink[];
  /** Shown with a declined or unknown question. */
  supported?: string[];
}

export const SUPPORTED_SCOPE = [
  '지금 설비 상태와 이상 (예: "지금 라인 상태는 어때?")',
  '라인 정지와 정지 원인 (예: "라인이 왜 멈췄어?")',
  '불량 원인 요인 (예: "두께 불량의 원인은 뭐야?")',
  '로트 이력 (예: "로트 CAL1-260930-02 이력 보여줘")',
  '태그·설비 정보 (예: "CAL1.WR01.REAR.TEMP.PV 태그 정보 알려줘", "워밍롤 상태")',
  '미수신 태그, 계량 비율, 원료 재고',
  '최적 운전 조건, 전력 피크, 에너지 원단위, 설비 효율(OEE)'
];

export const EXAMPLE_QUESTIONS = [
  '지금 라인 상태는 어때?',
  '라인이 왜 멈췄어?',
  '두께 불량의 원인은 뭐야?',
  '로트 CAL1-260930-02 이력 보여줘',
  'CAL1.WR01.REAR.TEMP.PV 태그 정보 알려줘',
  '데이터가 안 들어오는 태그 있어?',
  '이번 달 전력 피크는 언제였어?',
  '제품별 에너지 원단위 비교해줘',
  '최근 7일 OEE는?',
  '난연제 재고 얼마나 남았어?',
  '내일 날씨 어때?'
];

const OUT_OF_SCOPE = /(주가|주식|날씨|기온|환율|원자재\s*가격|가격\s*전망|뉴스|경쟁사|로또|코인|부동산|선거|축구|야구|맛집)/;

const nowIdx = (c: DemoContext) => minuteIndex(c.s, new Date(NOW).toISOString().slice(0, 16));
const eqOfTag = (tag: string) => {
  for (const area of DEMO.areas) for (const e of area.equipment) if (Object.values(e.bind).includes(tag)) return { area, e };
  return null;
};
const stateText = (s: DemoState | 'unbound') => (s === 'unbound' ? '표시 없음' : DEMO_STATE_LABEL[s]);
const eqLink = (area: string, eq: string, label: string): QnaLink => ({ label, to: 'DMO-010', params: { area, eq }, sys: 'Historian' });

// ---------- intents ----------

function aRefuse(): QnaAnswer {
  return {
    intent: 'refuse',
    paras: ['연결된 시연 공장 데이터(Historian 태그 값, MES 로트·정지, QMS 검사, EMS 전력)에는 이 질문에 답할 내용이 없습니다. 근거 없이 추측해서 답하지 않습니다.'],
    tools: [{ sys: 'AI', fn: 'router.classify', args: '질문 분류', out: '연결된 데이터 범위 밖' }],
    links: [],
    supported: SUPPORTED_SCOPE
  };
}

function aUnknown(q: string): QnaAnswer {
  return {
    intent: 'unknown',
    paras: ['질문을 이해하지 못했습니다. 이 해석기는 아래 유형의 질문에 답합니다. 설비 이름, 태그 이름, 로트 번호를 넣어 다시 물어보세요.'],
    tools: [{ sys: 'AI', fn: 'router.classify', args: `"${q.slice(0, 30)}"`, out: '해당 유형 없음' }],
    links: [],
    supported: SUPPORTED_SCOPE
  };
}

function aStatus(c: DemoContext): QnaAnswer {
  const i = nowIdx(c);
  const values = valuesAt(c.s, i);
  const rows: string[][] = [];
  const counts: Record<string, number> = {};
  for (const area of DEMO.areas) {
    const res = evaluateArea(area, values);
    for (const r of res) {
      if (r.state === 'unbound') continue;
      counts[r.state] = (counts[r.state] ?? 0) + 1;
      if (r.state !== 'normal') {
        const t = r.tiles.find((x) => x.state === r.state);
        rows.push([area.name, r.name, stateText(r.state), t ? `${t.label} ${t.text}${t.sub ? ` (${t.sub})` : ''}` : '']);
      }
    }
  }
  const stop = c.a.stops.find((x) => x.ongoing && x.source === 'MES');
  const n = sum(Object.values(counts));
  const paras = [
    `${hm(NOW)} 기준 상태 표시가 있는 설비 ${n}대 중 정상 ${counts.normal ?? 0}대, 주의 ${counts.warning ?? 0}대, 긴급 ${counts.critical ?? 0}대, 참고 ${counts.info ?? 0}대, 미수신 ${counts.missing ?? 0}대입니다.`,
    stop ? `카렌다 1라인은 ${hm(stop.t0)}부터 ${Math.round((NOW - stop.t0) / MINUTE)}분째 정지 중입니다 (MES 사유: ${stop.reason}).` : '진행 중인 라인 정지는 없습니다.',
    rows.length ? `정상이 아닌 설비는 ${rows.map((r) => `${r[1]}(${r[2]})`).join(', ')}입니다. 알림마다 AI 선제 조사 보고서가 있습니다.` : '정상이 아닌 설비는 없습니다.'
  ];
  return {
    intent: 'status',
    paras,
    tools: [
      { sys: 'Historian', fn: 'historian.snapshot', args: `태그 ${Object.keys(c.s.series).length}개, ${hm(NOW)}`, out: `설비 ${n}대 판정` },
      { sys: 'MES', fn: 'mes.stops', args: '진행 중', out: stop ? `${stop.id} · ${stop.reason} · ${hm(stop.t0)}~` : '없음' }
    ],
    table: rows.length ? { columns: ['구역', '설비', '상태', '근거'], rows } : undefined,
    links: [
      { label: '3D 공정 뷰', to: 'DMO-010', sys: 'Historian' },
      { label: 'AI 선제 조사', to: 'DMO-120', sys: 'AI' }
    ]
  };
}

function aStop(c: DemoContext): QnaAnswer {
  const { a } = c;
  const stop = a.stops.find((x) => x.ongoing && x.source === 'MES');
  const L = oeeLosses(a);
  const top = L.pareto.slice(0, 5);
  const paras: string[] = [];
  if (stop) {
    const past = a.stops.filter((x) => x.source === 'MES' && x.reason === stop.reason && !x.ongoing);
    const med = past.length ? Math.round(quantile(past.map((x) => x.m1 - x.m0), 0.5)) : 0;
    paras.push(`카렌다 1라인은 ${hm(stop.t0)}부터 정지 중이고, MES에 기록된 사유는 "${stop.reason}"(비계획)입니다. 지금까지 ${Math.round((NOW - stop.t0) / MINUTE)}분 경과했습니다.`);
    if (past.length) paras.push(`지난 30일 같은 사유 정지는 ${past.length}건, 중앙값 ${med}분이었습니다. 고장 부위는 MES 기록에 없어 확인할 수 없습니다.`);
  } else paras.push('지금 진행 중인 라인 정지는 없습니다.');
  paras.push(`지난 30일 정지 손실은 ${top.map((p) => `${p.name} ${fmt(p.hours, 1)}시간`).join(', ')} 순입니다.`);
  return {
    intent: 'stop',
    paras,
    tools: [
      { sys: 'MES', fn: 'mes.stops', args: 'line=CAL1, 진행 중', out: stop ? `${stop.id} · ${stop.reason}` : '없음' },
      { sys: 'MES', fn: 'mes.stops.summary', args: '지난 30일, 사유별', out: `${top.length}개 사유` },
      { sys: 'Historian', fn: 'historian.micro_stops', args: '속도 0 구간 자동 검출', out: `짧은 정지 ${L.pareto.find((p) => p.id === 'micro')?.count ?? 0}회` }
    ],
    table: { columns: ['정지 사유', '횟수', '시간(h)', '원천'], rows: top.map((p) => [p.name, fmt(p.count), fmt(p.hours, 1), p.src]) },
    links: [
      { label: '설비 효율', to: 'DMO-080', sys: 'MES' },
      { label: 'AI 선제 조사', to: 'DMO-120', sys: 'AI' }
    ]
  };
}

function targetOf(q: string): TargetKey {
  if (/두께/.test(q)) return 'pThk';
  if (/기포/.test(q)) return 'pBub';
  if (/표면|흠/.test(q)) return 'pSurf';
  return 'defect';
}

function aQuality(c: DemoContext, q: string): QnaAnswer {
  const { a } = c;
  const target = targetOf(q);
  const T = TARGETS[target];
  const rank = factorRank(a.lots, target);
  const fd = factorFinding(rank, target, rank[0].f.id, a.lots.length);
  const avg = mean(a.lots.map((l) => l[target as keyof Lot] as number));
  return {
    intent: 'quality',
    paras: [
      `지난 30일 로트 ${a.lots.length}개의 ${T.label} 평균은 ${fmt(avg, T.d)}${T.unit}입니다.`,
      `${T.label}에 영향이 가장 큰 공정 조건은 ${rank[0].f.label}입니다. ${fd.text}`,
      '영향도는 상관 관계이며 원인을 확정하지 않습니다. 품질 요인 분석 화면에서 구간별 분포를 확인하세요.'
    ],
    tools: [
      { sys: 'MES', fn: 'mes.lots', args: `line=CAL1, 지난 30일`, out: `완료 로트 ${a.lots.length}개` },
      { sys: 'QMS', fn: 'qms.lot_inspection', args: T.label, out: `평균 ${fmt(avg, T.d)}${T.unit}` },
      { sys: 'Historian', fn: 'historian.lot_means', args: `공정 조건 ${rank.length}개`, out: '로트 평균 결합' },
      { sys: 'AI', fn: 'analysis.factor_rank', args: `η² 5구간, 결과=${T.label}`, out: `1위 ${rank[0].f.label} η² ${fmt(rank[0].eta, 2)}` }
    ],
    table: { columns: ['요인', '원천', '영향도(η²)', '가장 나쁜 구간', `${T.label}(${T.unit})`], rows: rank.slice(0, 5).map((x) => [x.f.label, x.f.src, fmt(x.eta, 3), `${x.worst.label} ${x.f.unit}`.trim(), fmt(x.worst.mean, T.d)]) },
    links: [{ label: `품질 요인 분석 · ${T.label}`, to: 'DMO-050', params: { target, feat: rank[0].f.id }, sys: 'QMS' }]
  };
}

function aGolden(c: DemoContext): QnaAnswer {
  const g = goldenFinding(c.a, 'all');
  const rows = ['crRet', 'coolT', 'speedDev'].map((k) => g.summary.G.RM[k]).map((r) => [r.f.label, `${fmt(r.g10, r.f.d)}~${fmt(r.g90, r.f.d)} ${r.f.unit}`, r.rec == null ? '—' : `${fmt(r.rec, r.f.d)} ${r.f.unit}`]);
  return {
    intent: 'golden',
    paras: [g.text, `범위 안 로트 ${g.summary.G.IN.length}개, 밖 로트 ${g.summary.G.OUT.length}개를 비교했습니다. 권장 범위는 골든 로트(불량률 하위 40%이면서 원단위가 제품 중앙값 이하)의 10~90% 구간입니다.`],
    tools: [
      { sys: 'MES', fn: 'mes.lots', args: '지난 30일', out: `${c.a.lots.length}개` },
      { sys: 'QMS', fn: 'qms.lot_inspection', args: '불량률', out: `골든 로트 ${c.a.GOLDEN.length}개` },
      { sys: 'EMS', fn: 'ems.lot_energy', args: '원단위', out: '제품별 중앙값' },
      { sys: 'AI', fn: 'analysis.golden_range', args: '핵심 조건 3개', out: `불량률 범위 안 ${fmt(g.summary.mIn, 2)}% / 밖 ${fmt(g.summary.mOut, 2)}%` }
    ],
    table: { columns: ['조건', '권장 범위', '최근 7일 평균'], rows },
    links: [{ label: '최적 운전 조건', to: 'DMO-060', sys: 'AI' }]
  };
}

function aPeak(c: DemoContext): QnaAnswer {
  const { a } = c;
  const E = a.energy;
  const pk = peakDay(a);
  const R = restartPeaks(a);
  const top = E.top.slice(0, 5).map((b) => [mdhm(Date.parse(`${CFG.from}:00Z`) + b * 15 * MINUTE), fmt(a.Q15[b]), a.Q15S[b] ? '재가동 직후' : '운전 중']);
  return {
    intent: 'peak',
    paras: [
      `지난 30일 15분 최대 수요전력은 ${md(pk.peakAt)} ${hm(pk.peakAt)}의 ${fmt(pk.peak)} kW입니다.`,
      `재가동 직후 15분을 빼면 최대는 ${fmt(E.maxNo)} kW입니다. 30분 이상 정지 뒤 재가동 ${R.length}회 중 ${R.filter((r) => r.kw > E.maxNo).length}회가 이 값을 넘었습니다. 롤 재승온과 반바리 첫 배치가 겹치는 것이 원인으로 보입니다.`
    ],
    tools: [
      { sys: 'EMS', fn: 'ems.demand_15min', args: 'CAL1 계통 5개, 지난 30일', out: `최대 ${fmt(E.maxAll)} kW` },
      { sys: 'MES', fn: 'mes.stops', args: '30분 이상 정지 뒤 재가동', out: `${R.length}회` },
      { sys: 'AI', fn: 'analysis.peak_split', args: '재가동 구간 제외 최대', out: `${fmt(E.maxNo)} kW` }
    ],
    table: { columns: ['시각', '15분 수요(kW)', '구분'], rows: top },
    links: [{ label: '에너지 분석', to: 'DMO-070', params: { day: new Date(pk.t).toISOString().slice(0, 10) }, sys: 'EMS' }]
  };
}

function aIntensity(c: DemoContext): QnaAnswer {
  const { a } = c;
  const rows = PKEYS.map((k) => {
    const w1 = a.lots.filter((l) => l.prod === k && l.day >= DAYS - 7);
    const w0 = a.lots.filter((l) => l.prod === k && l.day >= DAYS - 14 && l.day < DAYS - 7);
    const sec = (L: Lot[]) => (L.length ? sum(L.map((l) => l.kwh)) / (sum(L.map((l) => l.kg)) / 1000) : NaN);
    return { k, n: w1.length, s1: sec(w1), s0: sec(w0) };
  });
  const ch = rows.filter((r) => Number.isFinite(r.s1) && Number.isFinite(r.s0)).map((r) => ({ ...r, d: r.s1 / r.s0 - 1 })).sort((x, y) => y.d - x.d);
  return {
    intent: 'intensity',
    paras: [
      `최근 7일 제품별 에너지 원단위(전력량 ÷ 생산량)는 ${rows.map((r) => `${productName(r.k)} ${fmt(r.s1)} kWh/t`).join(', ')}입니다.`,
      ch.length ? `그 전 7일과 비교하면 ${ch.map((r) => `${productName(r.k)} ${r.d >= 0 ? '+' : ''}${fmt(r.d * 100, 1)}%`).join(', ')}입니다.` : '비교할 이전 기간 로트가 없습니다.',
      '원단위는 라인 전력 계통 5개의 로트별 전력량을 생산량으로 나눈 값입니다.'
    ],
    tools: [
      { sys: 'EMS', fn: 'ems.lot_energy', args: '계통 5개, 로트 시간 배분', out: `로트 ${a.lots.length}개` },
      { sys: 'MES', fn: 'mes.lots', args: '제품별 생산량', out: `제품 ${PKEYS.length}종` },
      { sys: 'AI', fn: 'analysis.intensity', args: '최근 7일 vs 그 전 7일', out: ch.length ? `변화 최대 ${productName(ch[0].k)}` : '비교 없음' }
    ],
    table: { columns: ['제품', '로트(최근 7일)', '최근 7일 kWh/t', '그 전 7일 kWh/t'], rows: rows.map((r) => [productName(r.k), fmt(r.n), fmt(r.s1), fmt(r.s0)]) },
    links: [{ label: '에너지 분석', to: 'DMO-070', sys: 'EMS' }]
  };
}

function aOee(c: DemoContext): QnaAnswer {
  const { a } = c;
  const w1 = a.agg(DAYS - 7, DAYS - 1);
  const w0 = a.agg(DAYS - 14, DAYS - 8);
  const p = (v: number) => `${fmt(v * 100, 1)}%`;
  return {
    intent: 'oee',
    paras: [
      `최근 7일(${md(a.days[DAYS - 7].t)}~${md(a.days[DAYS - 1].t)}) OEE는 ${p(w1.oee)}로 그 전 7일 ${p(w0.oee)}보다 ${fmt((w1.oee - w0.oee) * 100, 1)}%p ${w1.oee >= w0.oee ? '높습니다' : '낮습니다'}.`,
      `시간 가동률 ${p(w1.avail)}, 성능 가동률 ${p(w1.perf)}, 양품률 ${p(w1.qual)}입니다. 오늘 진행분(정지 포함)은 분석 기간에 넣지 않았습니다.`
    ],
    tools: [
      { sys: 'MES', fn: 'mes.stops', args: '지난 14일, 계획 정비 제외', out: `정지 ${fmt(w1.stopMin)}분 (최근 7일)` },
      { sys: 'Historian', fn: 'historian.speed', args: '라인 속도, 짧은 정지', out: `짧은 정지 ${fmt(w1.micro)}분` },
      { sys: 'QMS', fn: 'qms.lot_inspection', args: '불량 중량', out: `불량률 ${fmt(w1.defRate, 2)}%` },
      { sys: 'AI', fn: 'analysis.oee', args: '가동률 × 성능 × 양품률', out: p(w1.oee) }
    ],
    table: { columns: ['항목', '최근 7일', '그 전 7일'], rows: [['OEE', p(w1.oee), p(w0.oee)], ['시간 가동률', p(w1.avail), p(w0.avail)], ['성능 가동률', p(w1.perf), p(w0.perf)], ['양품률', p(w1.qual), p(w0.qual)]] },
    links: [{ label: '설비 효율', to: 'DMO-080', sys: 'MES' }]
  };
}

function aLot(c: DemoContext, id: string): QnaAnswer {
  const { a } = c;
  const l = a.allLots.find((x) => x.id === id);
  if (!l)
    return {
      intent: 'lot',
      paras: [`로트 ${id}는 MES에 없습니다. 시연 로트 번호는 CAL1-YYMMDD-NN 형식이고 ${md(a.allLots[0].t0)}부터 ${md(a.allLots[a.allLots.length - 1].t0)}까지 있습니다 (예: ${a.allLots[a.allLots.length - 1].id}).`],
      tools: [{ sys: 'MES', fn: 'mes.lot.get', args: `lot=${id}`, out: '없음' }],
      links: []
    };
  const s = lotSummary(a, l);
  const rows: string[][] = [
    ['제품', productName(l.prod)],
    ['생산 시간', `${mdhm(l.t0)} ~ ${l.running ? '진행 중' : hm(l.t1)}`],
    ['생산량', `${fmt(l.kg)} kg`],
    ['원료 로트 · 수분', `${l.materialLot} · ${fmt(l.moisture, 2)}%`],
    ...(['crRet', 'coolT', 'bbT'] as const).map((k) => [FM[k].label, `${fmt(l[k], FM[k].d)} ${FM[k].unit}`]),
    ['불량률', Number.isFinite(l.defect) ? `${fmt(l.defect, 2)}% (${Object.entries(DEF_TYPES).map(([k, n]) => `${n} ${fmt(l[k as keyof Lot] as number, 2)}`).join(' · ')})` : '검사 전'],
    ['전력량 · 원단위', `${fmt(l.kwh)} kWh · ${fmt(l.sec)} kWh/t`]
  ];
  return {
    intent: 'lot',
    paras: [
      `${l.id}는 ${mdhm(l.t0)}에 시작한 ${productName(l.prod)} 로트입니다. 작업지시 ${l.workOrder}, 생산 ${fmt(l.kg)} kg.`,
      s.text
    ],
    tools: [
      { sys: 'MES', fn: 'mes.lot.get', args: `lot=${l.id}`, out: `${productName(l.prod)} · ${fmt(l.kg)} kg` },
      { sys: 'QMS', fn: 'qms.inspection.get', args: `lot=${l.id}`, out: Number.isFinite(l.defect) ? `불량률 ${fmt(l.defect, 2)}%` : '검사 전' },
      { sys: 'Historian', fn: 'historian.lot_means', args: `${hm(l.t0)}~${l.running ? '' : hm(l.t1)}, 공정 조건`, out: `롤 리턴 ${fmt(l.crRet, 1)} ℃ · 냉각롤 ${fmt(l.coolT, 1)} ℃` },
      { sys: 'EMS', fn: 'ems.lot_energy', args: `lot=${l.id}`, out: `${fmt(l.kwh)} kWh` }
    ],
    table: { columns: ['항목', '값'], rows },
    links: [{ label: `로트 추적 · ${l.id}`, to: 'DMO-040', params: { lot: l.id }, sys: 'MES' }]
  };
}

function tagStats(c: DemoContext, tag: string) {
  const v = minuteValues(c.s, tag).slice(0, nowIdx(c) + 1);
  const got = v.filter((x): x is number => x != null);
  return { n: v.length, got: got.length, min: got.length ? Math.min(...got) : NaN, max: got.length ? Math.max(...got) : NaN, avg: mean(got), now: v[v.length - 1] };
}

function aTag(c: DemoContext, tag: string): QnaAnswer {
  const t = tagById.get(tag);
  if (!t) {
    const near = [...tagById.keys()].filter((k) => k.startsWith(tag.split('.').slice(0, 2).join('.'))).slice(0, 4);
    return { intent: 'tag', paras: [`태그 ${tag}는 시연 공장 태그 목록에 없습니다.${near.length ? ` 비슷한 이름: ${near.join(', ')}` : ''}`], tools: [{ sys: 'Historian', fn: 'historian.meta.get', args: `tag=${tag}`, out: '없음' }], links: [] };
  }
  const where = eqOfTag(tag);
  const st = tagStats(c, tag);
  const pair = tag.endsWith('.PV') ? tag.replace(/\.PV$/, '.SV') : null;
  const sv = pair && tagById.has(pair) ? tagStats(c, pair) : null;
  const res = where ? evaluateArea(where.area, valuesAt(c.s, nowIdx(c))).find((r) => r.id === where.e.id) : null;
  const tile = res?.tiles.find((x) => x.tag === tag);
  const paras = [
    `${t.name}(${tag})입니다. ${where ? `${where.area.name} › ${where.e.name}(${where.e.id})` : '설비 연결 없음'}, 단위 ${t.unit}.${sv ? ` 짝 태그(설정값)는 ${pair}입니다.` : ''}`,
    st.got
      ? `최근 24시간 1분 값 ${st.got}/${st.n}개를 받았고 최소 ${fmt(st.min, t.digits)}, 평균 ${fmt(st.avg, t.digits)}, 최대 ${fmt(st.max, t.digits)} ${t.unit}입니다.${st.got < st.n ? ` ${st.n - st.got}분은 미수신이며 0으로 계산하지 않았습니다.` : ''}`
      : '최근 24시간 동안 값이 하나도 들어오지 않았습니다 (미수신).',
    st.now == null ? `지금(${hm(NOW)}) 값은 미수신입니다.` : `지금(${hm(NOW)}) 값은 ${fmt(st.now, t.digits)} ${t.unit}${sv?.now != null ? `, 설정 ${fmt(sv.now, t.digits)} ${t.unit}` : ''}${tile ? `, 상태 ${stateText(tile.state)}` : ''}입니다.`
  ];
  return {
    intent: 'tag',
    paras,
    tools: [
      { sys: 'Historian', fn: 'historian.meta.get', args: `tag=${tag}`, out: `${t.name} · ${t.unit}` },
      { sys: 'Historian', fn: 'historian.values', args: `${tag}${sv ? `, ${pair}` : ''}, 1분, 24시간`, out: `${st.got}/${st.n}분 수신` }
    ],
    table: { columns: ['항목', '값'], rows: [['최소', fmt(st.min, t.digits)], ['평균', fmt(st.avg, t.digits)], ['최대', fmt(st.max, t.digits)], ['수신', `${st.got}/${st.n}분`], ['지금', st.now == null ? '미수신' : fmt(st.now, t.digits)]] },
    links: where ? [eqLink(where.area.id, where.e.id, `3D 공정 뷰 · ${where.e.name}`)] : []
  };
}

function aEquipment(c: DemoContext, area: string, eqId: string): QnaAnswer {
  const A = DEMO.areas.find((x) => x.id === area)!;
  const e = A.equipment.find((x) => x.id === eqId)!;
  const res = evaluateArea(A, valuesAt(c.s, nowIdx(c))).find((r) => r.id === eqId)!;
  const tags = Object.values(e.bind);
  const bound = res.tiles.filter((t) => t.bound);
  return {
    intent: 'equipment',
    paras: [
      `${A.name}의 ${e.name}(${e.id}${res.typeName !== e.name ? `, ${res.typeName}` : ''})입니다. 연결된 태그는 ${tags.length}개입니다.`,
      bound.length ? `지금(${hm(NOW)}) 상태는 ${stateText(res.state)}이고 ${bound.map((t) => `${t.label} ${t.text}${t.sub ? ` (${t.sub})` : ''}`).join(', ')}입니다.` : '상태를 판정할 태그가 연결되어 있지 않습니다.'
    ],
    tools: [
      { sys: 'Historian', fn: 'historian.meta.search', args: `equipment=${area}.${e.id}`, out: `태그 ${tags.length}개` },
      { sys: 'Historian', fn: 'historian.snapshot', args: `${hm(NOW)}`, out: `상태 ${stateText(res.state)}` }
    ],
    table: bound.length ? { columns: ['항목', '값', '설정·비고', '상태'], rows: bound.map((t) => [t.label, t.text, t.sub || '—', stateText(t.state)]) } : undefined,
    links: [eqLink(area, e.id, `3D 공정 뷰 · ${e.name}`)]
  };
}

function aGaps(c: DemoContext): QnaAnswer {
  const i = nowIdx(c);
  const rows: string[][] = [];
  let partial = 0;
  for (const [tag, arr] of Object.entries(c.s.series)) {
    const v = arr.slice(0, i + 1);
    if (v[i] == null) {
      let k = i;
      while (k > 0 && v[k - 1] == null) k--;
      const w = eqOfTag(tag);
      rows.push([tag, tagById.get(tag)?.name ?? '', w ? `${w.area.id} › ${w.e.name}` : '—', hm(Date.parse(`${c.s.from}:00Z`) + k * MINUTE), `${i - k + 1}분`]);
    } else if (v.some((x) => x == null)) partial++;
  }
  const first = rows[0] ? eqOfTag(rows[0][0]) : null;
  return {
    intent: 'gaps',
    paras: [
      `태그 ${Object.keys(c.s.series).length}개 중 지금 값이 들어오지 않는 태그는 ${rows.length}개입니다.${rows.length ? ` ${rows.map((r) => `${r[1]}(${r[3]}부터 ${r[4]})`).join(', ')}.` : ''}`,
      `최근 24시간 중 잠시 끊겼다가 다시 들어온 태그는 ${partial}개입니다. 미수신 구간은 0이 아니라 빈 값으로 보관합니다.`
    ],
    tools: [{ sys: 'Historian', fn: 'historian.collection_status', args: `태그 ${Object.keys(c.s.series).length}개, 24시간`, out: `지금 미수신 ${rows.length}개 · 일시 중단 ${partial}개` }],
    table: rows.length ? { columns: ['태그', '이름', '위치', '미수신 시작', '경과'], rows } : undefined,
    links: [...(first ? [eqLink(first.area.id, first.e.id, `3D 공정 뷰 · ${first.e.name}`)] : []), { label: 'AI 선제 조사', to: 'DMO-120', sys: 'AI' }]
  };
}

function aStock(c: DemoContext): QnaAnswer {
  const i = nowIdx(c);
  const tanks = DEMO.areas.flatMap((A) => A.equipment.filter((e) => e.bind.stock).map((e) => ({ A, e })));
  const rows = tanks.map(({ e }) => {
    const v = minuteValues(c.s, e.bind.stock);
    const now = v[i];
    return [e.name, now == null ? '미수신' : `${fmt(now)} kg`, now == null ? '미수신' : now < STOCK_LOW_KG ? `참고 (${fmt(STOCK_LOW_KG)} kg 미만)` : '정상'];
  });
  const low = tanks.filter(({ e }) => (minuteValues(c.s, e.bind.stock)[i] ?? Infinity) < STOCK_LOW_KG);
  return {
    intent: 'stock',
    paras: [`${hm(NOW)} 재고는 ${rows.map((r) => `${r[0]} ${r[1]}`).join(', ')}입니다.`, low.length ? `보충 기준 ${fmt(STOCK_LOW_KG)} kg 아래인 탱크: ${low.map((x) => x.e.name).join(', ')}. 보충이 필요합니다. 소진 예상 시각은 AI 선제 조사 보고서에 있습니다.` : '보충 기준 아래인 탱크는 없습니다.'],
    tools: [{ sys: 'Historian', fn: 'historian.snapshot', args: `재고 태그 ${tanks.length}개`, out: `기준 미만 ${low.length}개` }],
    table: { columns: ['탱크', '재고', '판정'], rows },
    links: [...low.map((x) => eqLink(x.A.id, x.e.id, `3D 공정 뷰 · ${x.e.name}`)), { label: 'AI 선제 조사', to: 'DMO-120', sys: 'AI' }]
  };
}

function aWeigh(c: DemoContext): QnaAnswer {
  const i = nowIdx(c);
  const A = DEMO.areas.find((x) => x.id === 'CMP1')!;
  const pairs: { e: string; name: string; pv: string; sv: string }[] = [];
  for (const e of A.equipment)
    for (const [k, pv] of Object.entries(e.bind))
      if (/Pv$|^pv$/.test(k)) {
        const sv = e.bind[k.replace(/Pv$/, 'Sv').replace(/^pv$/, 'sv')];
        if (sv && /WT|DOSE/.test(pv)) pairs.push({ e: e.id, name: `${e.name} ${tagById.get(pv)?.name.replace(e.name, '').trim() ?? ''}`.trim(), pv, sv });
      }
  const rows = pairs.map((p) => {
    const b = weighBatches(c.s, p.pv, p.sv, i - 120, i);
    const r = b.length ? mean(b.map((x) => x.ratio)) : NaN;
    return { p, n: b.length, r };
  });
  const bad = rows.filter((x) => x.r > 1.05);
  return {
    intent: 'weigh',
    paras: [
      `최근 2시간 배합 구역 계량 ${rows.length}곳의 배치 평균 계량 비율(설정 대비)을 봤습니다.`,
      bad.length ? `${bad.map((x) => `${x.p.name} ${fmt(x.r * 100, 1)}%`).join(', ')}이(가) 주의 기준 105%를 넘었습니다. 나머지는 기준 안입니다.` : '모두 주의 기준 105% 안입니다.'
    ],
    tools: [{ sys: 'Historian', fn: 'historian.values', args: `계량 태그 ${rows.length}쌍, 1분, 최근 2시간`, out: `기준 초과 ${bad.length}곳` }],
    table: { columns: ['계량', '배치 수', '설정 대비'], rows: rows.map((x) => [x.p.name, fmt(x.n), Number.isFinite(x.r) ? `${fmt(x.r * 100, 1)}%` : '—']) },
    links: [...bad.map((x) => eqLink('CMP1', x.p.e, `3D 공정 뷰 · ${x.p.name}`)), { label: 'AI 선제 조사', to: 'DMO-120', sys: 'AI' }]
  };
}

// ---------- router ----------

const EQ_NAMES = DEMO.areas.flatMap((A) => A.equipment.map((e) => ({ area: A.id, id: e.id, name: e.name }))).sort((x, y) => y.name.length - x.name.length);

/** Answer a question from the demo plant data (deterministic). */
export function answerQuestion(c: DemoContext, question: string): QnaAnswer {
  const q = question.replace(/\s+/g, ' ').trim();
  if (OUT_OF_SCOPE.test(q)) return aRefuse();
  const lot = q.toUpperCase().match(/CAL1-\d{6}-\d{2}/);
  if (lot) return aLot(c, lot[0]);
  const tag = q.toUpperCase().match(/\b(?:CAL1|CMP1)(?:\.[A-Z0-9]+)+\b/);
  if (tag) return aTag(c, tag[0]);
  if (/(미수신|안\s*들어|수집.*(중단|끊|안)|끊긴|값이 없|데이터가 없)/.test(q)) return aGaps(c);
  if (/재고|소진/.test(q)) return aStock(c);
  if (/계량|과투입|투입량/.test(q)) return aWeigh(c);
  if (/(정지|멈췄|멈춘|멈춰|고장|다운타임)/.test(q)) return aStop(c);
  if (/(피크|최대\s*수요|수요\s*전력|최대\s*전력|계약\s*전력)/.test(q)) return aPeak(c);
  if (/(원단위|kWh\/t|톤당|에너지)/i.test(q)) return aIntensity(c);
  if (/(최적|골든|권장\s*(범위|조건)|운전\s*조건)/.test(q)) return aGolden(c);
  if (/(불량|두께|기포|표면|흠|품질|수율)/.test(q)) return aQuality(c, q);
  if (/(OEE|종합\s*효율|설비\s*효율|가동률|효율)/i.test(q)) return aOee(c);
  const eq = EQ_NAMES.find((e) => q.includes(e.name));
  if (eq) return aEquipment(c, eq.area, eq.id);
  if (/(상태|이상|알람|경보|현황|지금|현재)/.test(q)) return aStatus(c);
  return aUnknown(q);
}

/** Connected data of the demo plant (cards beside the conversation). */
export function sourceCounts(c: DemoContext) {
  return [
    { sys: 'Historian' as Sys, value: Object.keys(c.s.series).length, unit: '태그', note: '1분 값 24시간 · 공정 태그 5분 평균 30일' },
    { sys: 'MES' as Sys, value: c.a.allLots.length, unit: '로트', note: `정지 기록 ${c.a.stops.filter((s) => s.source === 'MES').length}건` },
    { sys: 'QMS' as Sys, value: c.a.lots.length, unit: '검사', note: '로트별 불량 유형 4종 · 두께 편차' },
    { sys: 'EMS' as Sys, value: CFG.energyCircuits.length, unit: '계통', note: '15분 평균 전력 30일' }
  ];
}
