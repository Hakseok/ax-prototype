// P13 공정도형, 3D mode (D-80): the demo plant's process view. The scene (scene3d/DemoScene) only
// draws; values, states and rules come from src/data/demoPlant.ts. View only: layout changes stay
// with the screen designer (SET-080). Time goes back up to 24 hours in 1-minute steps.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Segmented, Skeleton, Slider, Tooltip } from 'antd';
import { CompressOutlined } from '@ant-design/icons';
import { useSearchParams } from 'react-router-dom';
import { Panel } from '../../components/Panel';
import { StatusBadge } from '../../components/StatusBadge';
import { DEMO, DEMO_STATE_LABEL, DEMO_TYPES, countStates, evaluateArea, loadDemoSeries, timeAt, valuesAt, type DemoState, type EquipmentResult } from '../../data/demoPlant';
import { useTheme } from '../../theme/ThemeProvider';
import { ScreenLayout } from '../../shell/ScreenLayout';
import type { TemplateProps } from '../../shell/ScreenHost';
import { useAsync } from '../common/useAsync';
import type { DemoScene, Look } from './scene3d/DemoScene';
import '../common/patterns.css';
import './P13.css';

const LOOK_OPTIONS = [
  { value: 'standard', label: '기본' },
  { value: 'hologram', label: '홀로그램' }
];
export const ORDER: DemoState[] = ['critical', 'warning', 'info', 'missing', 'normal'];

export function StateMark({ state }: { state: DemoState | 'unbound' }) {
  if (state === 'unbound') return <span className="caption">태그 없음</span>;
  if (state === 'missing') return <span className="scene3d-missing">{DEMO_STATE_LABEL.missing}</span>;
  return <StatusBadge level={state} />;
}

/** Tag values and rule results of the selected machine (DMO-010, DMO-020). */
export function EquipmentDetail({ pick, type, hint }: { pick: EquipmentResult | null; type?: string; hint: string }) {
  if (!pick || !type) return <p className="caption">{hint}</p>;
  const tiles = pick.tiles.filter((t) => t.bound);
  return (
    <div className="scene3d-detail">
      <div className="scene3d-detail__head">
        <strong>{pick.name}</strong>
        <span className="caption">{pick.typeName}</span>
        <StateMark state={pick.state} />
      </div>
      <p className="caption">{DEMO_TYPES[type].desc}</p>
      {tiles.length === 0 ? (
        <p className="caption">연결된 태그가 없는 설비입니다.</p>
      ) : (
        <dl className="scene3d-tiles">
          {tiles.map((t) => (
            <div key={t.label} className="scene3d-tile">
              <dt>{t.label}</dt>
              <dd className="num">{t.text}</dd>
              <dd className="caption">{t.sub || t.tag}</dd>
              <dd><StateMark state={t.state} /></dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

/** Machines ordered by state, worst first; markers number the alarms (digital twin look). */
export function StateList({ ranked, selected, onPick, markers }: { ranked: EquipmentResult[]; selected: string | null; onPick: (id: string) => void; markers?: Map<string, number> | null }) {
  return (
    <ul className="scene3d-list">
      {ranked.map((r) => (
        <li key={r.id}>
          <button type="button" className={`scene3d-list__item${r.id === selected ? ' is-selected' : ''}`} onClick={() => onPick(r.id)}>
            <StateMark state={r.state} />
            <span>
              {markers?.has(r.id) && <span className="scene3d-list__no num">{markers.get(r.id)}</span>}
              {r.name}
            </span>
            <span className="caption">{r.tiles.find((t) => t.state === r.state && r.state !== 'normal')?.label ?? ''}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Scene({ areaId, look, results, selected, onSelect, resetKey }: { areaId: string; look: Look; results: EquipmentResult[]; selected: string | null; onSelect: (id: string | null) => void; resetKey: number }) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<DemoScene | null>(null);
  const { revision: theme } = useTheme();
  const area = DEMO.areas.find((a) => a.id === areaId)!;
  const select = useRef(onSelect);
  select.current = onSelect;
  const [ready, setReady] = useState(0);
  const latest = useRef({ results, selected });
  latest.current = { results, selected };
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let alive = true;
    let s: DemoScene | null = null;
    // three.js loads only when a 3D screen opens, so other screens start without it.
    void import('./scene3d/DemoScene').then(({ DemoScene: Scene3d }) => {
      if (!alive) return;
      s = new Scene3d(el, area, look, (id) => select.current(id));
      scene.current = s;
      s.update(latest.current.results, latest.current.selected);
      setReady((n) => n + 1);
    });
    return () => {
      alive = false;
      s?.dispose();
      scene.current = null;
    };
    // The scene reads its colors from the theme tokens, so a theme change builds it again.
  }, [area, look, theme]);
  useEffect(() => scene.current?.update(results, selected), [results, selected, ready]);
  useEffect(() => {
    if (resetKey) scene.current?.reset();
  }, [resetKey]);
  useEffect(() => {
    if (selected) scene.current?.focus(selected);
  }, [selected]);
  return <div ref={host} className={`scene3d scene3d--${look}`} />;
}

export function P13Scene3d({ entry, badges }: TemplateProps) {
  const [params, setParams] = useSearchParams();
  const set = (k: string, v: string | null) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (v === null) next.delete(k);
      else next.set(k, v);
      return next;
    }, { replace: true });
  const areaId = DEMO.areas.some((a) => a.id === params.get('area')) ? params.get('area')! : DEMO.areas[0].id;
  const area = DEMO.areas.find((a) => a.id === areaId)!;
  const look: Look = params.get('look') === 'holo' ? 'hologram' : 'standard';
  const selected = area.equipment.some((e) => e.id === params.get('eq')) ? params.get('eq') : null;
  const [resetKey, setResetKey] = useState(0);

  const series = useAsync(loadDemoSeries, 'demo-series');
  const last = (series.value?.minutes ?? 1) - 1;
  const [idx, setIdx] = useState<number | null>(null);
  const i = idx ?? last;
  const at = series.value ? timeAt(series.value, i) : null;
  const results = useMemo(() => (series.value ? evaluateArea(area, valuesAt(series.value, i)) : []), [series.value, area, i]);
  const counts = countStates(results);
  const pick = results.find((r) => r.id === selected) ?? null;
  const pickDef = selected ? area.equipment.find((e) => e.id === selected) : undefined;
  const ranked = [...results].filter((r) => r.state !== 'unbound').sort((a, b) => ORDER.indexOf(a.state as DemoState) - ORDER.indexOf(b.state as DemoState));

  const toolbar = (
    <>
      <Segmented size="small" value={areaId} onChange={(v) => setParams(new URLSearchParams({ ...Object.fromEntries(params), area: String(v), eq: '' }), { replace: true })} options={DEMO.areas.map((a) => ({ value: a.id, label: a.name }))} aria-label="구역" />
      <Segmented size="small" value={look} onChange={(v) => set('look', v === 'hologram' ? 'holo' : null)} options={LOOK_OPTIONS} aria-label="스타일" />
      <span className="scene3d__counts">
        {ORDER.map((s) => (
          <span key={s} className="scene3d__count">
            <StateMark state={s} /> <span className="num">{counts[s]}</span>
          </span>
        ))}
      </span>
      <span className="toolbar__spacer" />
      <Tooltip title="전체 보기">
        <Button size="small" icon={<CompressOutlined />} aria-label="전체 보기" onClick={() => setResetKey((k) => k + 1)} />
      </Tooltip>
      {series.value && (
        <span className="p13__playback">
          <Slider className="p13__slider" min={0} max={last} value={i} onChange={(v) => setIdx(v === last ? null : v)} tooltip={{ formatter: (v) => (series.value ? timeAt(series.value, v ?? 0).slice(11) : '') }} aria-label="기준 시각" />
          <span className="num p13__time">{at?.replace('T', ' ').slice(5)}{idx === null ? ' 현재' : ''}</span>
        </span>
      )}
    </>
  );

  return (
    <ScreenLayout entry={entry} badges={badges} toolbar={toolbar} bodyMode="fit">
      {series.error ? (
        <p className="caption">{series.error}</p>
      ) : !series.value ? (
        <Skeleton active />
      ) : (
        <div className="p13">
          <Panel className="p13__canvas-panel" title={`${DEMO.displayName} · ${area.name}`} caption={`${area.summary} · 1분 값 · 조회 전용 · 가상 태그`}>
            <Scene areaId={areaId} look={look} results={results} selected={selected} onSelect={(id) => set('eq', id && id !== selected ? id : null)} resetKey={resetKey} />
          </Panel>
          <div className="p13__side">
            <Panel title="선택 설비" className="p13__detail">
              <EquipmentDetail pick={pick} type={pickDef?.type} hint="3D 화면에서 설비나 상태 표시를 누르면 태그 값과 판정 근거가 보입니다. 끌어서 돌리고, 휠로 확대합니다." />
            </Panel>
            <Panel title="설비 상태" caption={at ? `${at.slice(11)} 기준` : ''} className="p13__alerts">
              <StateList ranked={ranked} selected={selected} onPick={(id) => set('eq', id === selected ? null : id)} />
            </Panel>
          </div>
        </div>
      )}
    </ScreenLayout>
  );
}
