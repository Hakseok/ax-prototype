// DMO-110 기능 정의 (P10 frame, exception: a feature definition document from the screen definition,
// with a PDF of the same content; not a periodic report).
import { App, Button } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import { Panel } from '../../components/Panel';
import { button, menu } from '../../config';
import { saveFile } from '../../report/save';
import { useShellLink } from '../../shell/links';
import type { DemoScreenProps } from './types';
import './demo.css';

interface SpecReport {
  summary: string;
  architecture: { title: string; boxes: { name: string; text: string }[] }[];
  dataFlow: string[][];
  features: string[][];
  criteria: string;
  assumptions: string[];
}
const FEATURE_HEAD = ['ID', '기능', '내용', '데이터', '기능 분류', '단계', '화면', '효용'];
const FLOW_HEAD = ['데이터', '생성 파일', 'DB 저장', '쓰는 곳'];
const nameOf = (id: string) => menu.screens.find((s) => s.id === id)?.name ?? id;

export function Spec({ def, layout }: DemoScreenProps) {
  const { message } = App.useApp();
  const link = useShellLink();
  const r = def.report as unknown as SpecReport;
  const exportPdf = async () => {
    try {
      const { buildDocPdf } = await import('../../report/taskPdf');
      const blob = await buildDocPdf('통합 분석 기능 정의', `소재 시연공장(가상) 카렌다 1라인 · ${r.summary}`, [
        { h: '1. 구성' },
        ...r.architecture.map((c) => ({ p: `${c.title}: ${c.boxes.map((b) => `${b.name} — ${b.text}`).join(' / ')}` })),
        { h: '2. 데이터 흐름' },
        { table: [FLOW_HEAD, ...r.dataFlow] },
        { h: '3. 기능 목록과 우선순위' },
        { table: [FEATURE_HEAD, ...r.features.map((f) => f.map((c, i) => (i === 6 ? (c ? `${c} ${nameOf(c)}` : '—') : c)))], widths: [22, 60, '*', 34, 52, 24, 52, 90] },
        { p: r.criteria },
        { h: '4. 가정과 한계' },
        ...r.assumptions.map((p) => ({ p: `· ${p}` }))
      ]);
      const res = await saveFile('DMO-110_기능정의.pdf', blob);
      if (res !== 'saved') message.info('파일 저장을 진행하지 않았습니다.');
    } catch (e) {
      message.error(`PDF를 만들지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  return layout(
    <div className="dm-page">
      <div className="caption">{r.summary}</div>
      <Panel title="구성" caption="네 시스템은 그대로 두고 분석 계층만 추가">
        <div className="dm-arch">
          {r.architecture.map((c) => (
            <div className="dm-arch__col" key={c.title}>
              <h3>{c.title}</h3>
              {c.boxes.map((b) => (
                <div className="dm-arch__box" key={b.name}><strong>{b.name}</strong><span className="caption">{b.text}</span></div>
              ))}
            </div>
          ))}
        </div>
      </Panel>
      <Panel title="데이터 흐름" caption="생성 데이터 → 저장소 → 분석 화면">
        <table className="dm-table">
          <thead><tr>{FLOW_HEAD.map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{r.dataFlow.map((row) => <tr key={row[0]}>{row.map((c, i) => <td key={i}>{c}</td>)}</tr>)}</tbody>
        </table>
      </Panel>
      <Panel title="기능 목록과 우선순위" caption="1차 = 이번에 구현 · 데이터: H Historian · M MES · Q QMS · E EMS">
        <table className="dm-table">
          <thead><tr>{FEATURE_HEAD.map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>
            {r.features.map((f) => (
              <tr key={f[0]}>
                <td className="num">{f[0]}</td><td><strong>{f[1]}</strong></td><td>{f[2]}</td><td>{f[3]}</td><td>{f[4]}</td><td>{f[5]}</td>
                <td>{f[6] ? <Link to={link(f[6])}>{nameOf(f[6])}</Link> : <span className="caption">—</span>}</td><td>{f[7]}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="caption">{r.criteria}</div>
      </Panel>
      <Panel title="가정과 한계">
        <ul className="dm-stack" style={{ margin: 0 }}>{r.assumptions.map((p) => <li key={p}>{p}</li>)}</ul>
      </Panel>
    </div>,
    { primary: <Button type="primary" icon={<DownloadOutlined />} onClick={exportPdf}>{button('내보내기')}</Button> }
  );
}
