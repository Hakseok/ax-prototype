// P13 공정도형, twin mode (D-81): the demo plant's live twin of the calender line CAL1. The scene
// (scene3d/TwinScene) only draws; states come from src/data/demoPlant.ts and the production estimate,
// roll and batch cycle from src/data/demoTwin.ts. View only. Moving parts play at "현재" and stand
// still at the minute chosen with the time slider (24 hours, 1-minute steps).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Segmented, Skeleton, Slider, Tooltip } from 'antd';
import { CompressOutlined } from '@ant-design/icons';
import { useSearchParams } from 'react-router-dom';
import { Chart } from '../../components/Chart';
import { Panel } from '../../components/Panel';
import { button } from '../../config';
import { DEMO, countStates, evaluateArea, loadDemoSeries, timeAt, valuesAt, type DemoState, type EquipmentResult } from '../../data/demoPlant';
import { ROLL_CHANGE_M, productionByHour, twinArea, twinStatus, type TwinStatus } from '../../data/demoTwin';
import { useTheme } from '../../theme/ThemeProvider';
import { ScreenLayout } from '../../shell/ScreenLayout';
import type { TemplateProps } from '../../shell/ScreenHost';
import { useAsync } from '../common/useAsync';
import { EquipmentDetail, ORDER, StateList, StateMark } from './P13Scene3d';
import type { NearMachine, TwinScene } from './scene3d/TwinScene';
import { CCTV_CAMERAS, CCTV_SIZE, TWIN_LOOKS, TWIN_ZONES, type TwinLook, type TwinZone } from './scene3d/twinViews';
import '../common/patterns.css';
import './P13.css';

const fmt = (v: number, d = 0) => v.toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const worst = (rs: EquipmentResult[]): DemoState | 'unbound' => {
  const states = rs.map((r) => r.state).filter((s): s is DemoState => s !== 'unbound');
  return states.length ? states.sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))[0] : 'unbound';
};

interface SceneProps {
  look: TwinLook;
  zone: TwinZone;
  results: EquipmentResult[];
  selected: string | null;
  markers: Map<string, number> | null;
  status: TwinStatus;
  playing: boolean;
  cctv: boolean;
  walking: boolean;
  resetKey: number;
  onSelect: (id: string | null) => void;
  onWalkEnd: () => void;
  at: string;
}

function Scene(p: SceneProps) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<TwinScene | null>(null);
  const cctvCanvases = useRef<(HTMLCanvasElement | null)[]>([]);
  const map = useRef<HTMLCanvasElement>(null);
  const { revision: theme } = useTheme();
  const [ready, setReady] = useState(0);
  const [near, setNear] = useState<NearMachine | null>(null);
  const cb = useRef({ onSelect: p.onSelect, onWalkEnd: p.onWalkEnd });
  cb.current = { onSelect: p.onSelect, onWalkEnd: p.onWalkEnd };
  const latest = useRef(p);
  latest.current = p;
  const area = twinArea();

  const push = useCallback(() => {
    const s = scene.current;
    if (!s) return;
    const { results, selected, markers, status, playing } = latest.current;
    s.update(results, selected, markers, { speed: status.speed, running: status.running, mixPv: status.mixPv, mixSv: status.mixSv, rollDiameterMm: status.rollDiameterMm, playing });
  }, []);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let alive = true;
    let s: TwinScene | null = null;
    // three.js loads only when a 3D screen opens, so other screens start without it.
    void import('./scene3d/TwinScene').then(({ TwinScene: Scene3d }) => {
      if (!alive) return;
      s = new Scene3d(el, area, p.look, (id) => cb.current.onSelect(id), setNear, () => cb.current.onWalkEnd());
      scene.current = s;
      (el as HTMLElement & { twin?: TwinScene }).twin = s;
      setReady((n) => n + 1);
    });
    return () => {
      alive = false;
      s?.dispose();
      scene.current = null;
    };
    // The scene reads its colors from the theme tokens, so a theme change builds it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.look, theme]);

  useEffect(push, [p.results, p.selected, p.markers, p.status, p.playing, ready, push]);
  useEffect(() => {
    if (ready) scene.current?.zone(p.zone);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.zone, ready]);
  useEffect(() => {
    if (p.resetKey) scene.current?.zone(latest.current.zone);
  }, [p.resetKey]);
  useEffect(() => {
    if (p.selected) scene.current?.focus(p.selected);
  }, [p.selected]);
  useEffect(() => {
    scene.current?.setCctv(p.cctv ? (cctvCanvases.current.filter(Boolean) as HTMLCanvasElement[]) : null);
  }, [p.cctv, ready]);
  useEffect(() => {
    scene.current?.setWalk(p.walking, p.walking ? map.current : null);
  }, [p.walking, ready]);

  const camState = (equipment: string[]) => worst(p.results.filter((r) => equipment.includes(r.id)));

  return (
    <div className={`scene3d scene3d--${p.look} twin${p.look === 'twin' ? ' twin--glass' : ''}`}>
      <div ref={host} className="twin__host" />
      <div className="twin-hud twin-flow" aria-label="재료 흐름">
        <span className="caption">재료 흐름</span>
        <span>배치 <strong className="num">{fmt(p.status.batches)}</strong>회 투하</span>
        <span>다음 배치 <strong className="num">{p.status.nextBatchS === null ? '미수신' : mmss(p.status.nextBatchS)}</strong></span>
        <span>시트 <strong className="num">{p.status.speed === null ? '미수신' : `${fmt(p.status.speed, 1)} m/min`}</strong></span>
        <span>권취 <strong className="num">{fmt(p.status.rollLengthM)}</strong> / {fmt(ROLL_CHANGE_M)} m</span>
        <span className="caption">{p.playing ? '재생 중' : '정지 · 고른 시각'}</span>
      </div>
      {p.cctv && (
        <div className="twin-hud twin-cctv" aria-label="가상 CCTV (3D 장면)">
          <div className="twin-cctv__head">
            <strong>가상 CCTV (3D 장면)</strong>
            <span className="caption num">{p.at.replace('T', ' ').slice(5)}</span>
          </div>
          {CCTV_CAMERAS.map((c, i) => (
            <button key={c.id} type="button" className="twin-cctv__card" title={`${c.name} 쪽으로 시점 이동`} onClick={() => scene.current?.viewFrom(i)}>
              <canvas ref={(el) => {
                cctvCanvases.current[i] = el;
              }} width={CCTV_SIZE.w} height={CCTV_SIZE.h} className="twin-cctv__view" />
              <span className="twin-cctv__label">
                <span className="num">{c.id}</span> {c.name}
                <StateMark state={camState(c.equipment)} />
              </span>
            </button>
          ))}
        </div>
      )}
      {p.walking && (
        <>
          <div className="twin-hud twin-walk">
            <span>W·A·S·D 또는 방향키로 이동 · 끌어서 둘러보기 · Shift 빠르게 · Esc 나가기</span>
            <span className="caption">{near ? `가까운 설비: ${near.name} (${near.distance < 1 ? '바로 앞' : `${fmt(near.distance, 1)} m`})` : '가까운 설비 없음'}</span>
          </div>
          <div className="twin-hud twin-map" aria-label="미니맵">
            <canvas ref={map} width={300} height={110} />
          </div>
        </>
      )}
    </div>
  );
}

export function P13Twin({ entry, badges }: TemplateProps) {
  const [params, setParams] = useSearchParams();
  const set = (k: string, v: string | null) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (v === null) next.delete(k);
      else next.set(k, v);
      return next;
    }, { replace: true });
  const area = twinArea();
  const look: TwinLook = TWIN_LOOKS.some((l) => l.value === params.get('look')) ? (params.get('look') as TwinLook) : 'photo';
  const zone: TwinZone = TWIN_ZONES.some((z) => z.value === params.get('zone')) ? (params.get('zone') as TwinZone) : 'all';
  const selected = area.equipment.some((e) => e.id === params.get('eq')) ? params.get('eq') : null;
  const [resetKey, setResetKey] = useState(0);
  const [cctv, setCctv] = useState(params.get('cctv') === '1');
  const [walking, setWalking] = useState(params.get('walk') === '1');

  const series = useAsync(loadDemoSeries, 'demo-series');
  const last = (series.value?.minutes ?? 1) - 1;
  const [idx, setIdx] = useState<number | null>(null);
  const i = idx ?? last;
  const playing = idx === null;
  const at = series.value ? timeAt(series.value, i) : '';
  const results = useMemo(() => (series.value ? evaluateArea(area, valuesAt(series.value, i)) : []), [series.value, area, i]);
  const status = useMemo(() => (series.value ? twinStatus(series.value, i) : null), [series.value, i]);
  const hours = useMemo(() => (series.value ? productionByHour(series.value, i) : []), [series.value, i]);
  const counts = countStates(results);
  const pick = results.find((r) => r.id === selected) ?? null;
  const pickDef = selected ? area.equipment.find((e) => e.id === selected) : undefined;
  const ranked = useMemo(() => [...results].filter((r) => r.state !== 'unbound').sort((a, b) => ORDER.indexOf(a.state as DemoState) - ORDER.indexOf(b.state as DemoState)), [results]);
  // Digital twin look: numbered alarm markers shared by the chips and the state list.
  const markers = useMemo(() => (look === 'twin' ? new Map(ranked.filter((r) => r.state !== 'normal').map((r, k) => [r.id, k + 1])) : null), [look, ranked]);
  const hoursTotal = hours.reduce((a, h) => a + (h.lengthM ?? 0), 0);
  const partial = hours.filter((h) => h.state === 'partial' || h.state === 'missing');

  const toolbar = (
    <>
      <Segmented size="small" value={zone} onChange={(v) => set('zone', v === 'all' ? null : String(v))} options={TWIN_ZONES.map((z) => ({ value: z.value, label: z.label }))} aria-label="구역" />
      <Segmented size="small" value={look} onChange={(v) => set('look', v === 'photo' ? null : String(v))} options={TWIN_LOOKS} aria-label="스타일" />
      <span className="scene3d__counts">
        {ORDER.map((s) => (
          <span key={s} className="scene3d__count">
            <StateMark state={s} /> <span className="num">{counts[s]}</span>
          </span>
        ))}
      </span>
      <span className="toolbar__spacer" />
      <Button size="small" type={cctv ? 'primary' : 'default'} aria-pressed={cctv} onClick={() => setCctv((v) => !v)}>
        {button('CCTV')}
      </Button>
      <Button size="small" type={walking ? 'primary' : 'default'} aria-pressed={walking} onClick={() => setWalking((v) => !v)}>
        {button('걷기')}
      </Button>
      <Tooltip title="전체 보기">
        <Button size="small" icon={<CompressOutlined />} aria-label="전체 보기" onClick={() => setResetKey((k) => k + 1)} />
      </Tooltip>
      {series.value && (
        <span className="p13__playback">
          <Slider className="p13__slider" min={0} max={last} value={i} onChange={(v) => setIdx(v === last ? null : v)} tooltip={{ formatter: (v) => (series.value ? timeAt(series.value, v ?? 0).slice(11) : '') }} aria-label="기준 시각" />
          <span className="num p13__time">{at.replace('T', ' ').slice(5)}{playing ? ' 현재' : ''}</span>
        </span>
      )}
    </>
  );

  return (
    <ScreenLayout entry={entry} badges={badges} toolbar={toolbar} bodyMode="fit">
      {series.error ? (
        <p className="caption">{series.error}</p>
      ) : !series.value || !status ? (
        <Skeleton active />
      ) : (
        <div className="p13">
          <Panel className="p13__canvas-panel" title={`${DEMO.displayName} · ${area.name}`} caption="라이브 트윈 · 1분 값 · 조회 전용 · 가상 태그">
            <Scene
              look={look}
              zone={zone}
              results={results}
              selected={selected}
              markers={markers}
              status={status}
              playing={playing}
              // The walk overlays take the bottom of the view, so the CCTV strip waits while walking.
              cctv={cctv && !walking}
              walking={walking}
              resetKey={resetKey}
              at={at}
              onSelect={(id) => set('eq', id && id !== selected ? id : null)}
              onWalkEnd={() => setWalking(false)}
            />
          </Panel>
          <div className="p13__side">
            <Panel title="생산 현황 (추정)" caption={`${at.slice(11)} 기준`} className="twin-prod">
              <dl className="twin-kpis">
                <div>
                  <dt>와인더 속도</dt>
                  <dd className="num">{status.speed === null ? <span className="scene3d-missing">미수신</span> : `${fmt(status.speed, 1)} m/min`}</dd>
                </div>
                <div>
                  <dt>생산 길이 (막대 합계)</dt>
                  <dd className="num">{fmt(hoursTotal)} m</dd>
                </div>
                <div>
                  <dt>현재 롤</dt>
                  <dd className="num">{fmt(status.rollLengthM)} / {fmt(ROLL_CHANGE_M)} m</dd>
                  <dd className="caption num">지름 {fmt(status.rollDiameterMm)} mm</dd>
                </div>
                <div>
                  <dt>롤 교체</dt>
                  <dd className="num">{fmt(status.rollsChanged)}회</dd>
                  <dd className="caption num">{status.lastChangeAt ? `마지막 ${status.lastChangeAt.slice(11)}` : '없음'}</dd>
                </div>
              </dl>
              <Chart
                categories={hours.map((h) => h.label)}
                series={[{ name: '시간당 생산 길이 (추정)', data: hours.map((h) => h.lengthM), kind: 'bar', color: 'actual', pattern: 'hatch' }]}
                unit="m"
                ariaLabel="시간당 생산 길이 추정 막대 차트"
                fill
              />
              <p className="caption">
                추정: 와인더 메인 속도를 1분씩 적분한 길이. 미수신 분은 0으로 넣지 않는다
                {partial.length ? ` · ${partial.map((h) => `${h.label} ${h.expected - h.received}분 미수신`).join(', ')}` : ''}
              </p>
            </Panel>
            <Panel title="선택 설비" className="p13__detail">
              <EquipmentDetail pick={pick} type={pickDef?.type} hint="설비나 상태 표시를 누르면 태그 값과 판정 근거가 보입니다. 끌어서 돌리고 휠로 확대합니다. 가상 CCTV 화면을 누르면 그 위치로 시점이 옮겨 갑니다." />
            </Panel>
            <Panel title="설비 상태" caption={`${at.slice(11)} 기준`} className="p13__alerts">
              <StateList ranked={ranked} selected={selected} markers={markers} onPick={(id) => set('eq', id === selected ? null : id)} />
            </Panel>
          </div>
        </div>
      )}
    </ScreenLayout>
  );
}
