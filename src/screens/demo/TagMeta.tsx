// DMO-140 태그 메타정보 설정 (P6 frame, exception: a setup wizard — CSV upload read in the browser,
// automatic assignment with sources and confidences, a hierarchy tree with an editable grid and
// undo, CSV export). All rules and numbers come from src/data/demo/tagMeta.ts; the code lists from
// config/tag-meta.json. The uploaded file never leaves the browser; people's edits, confirmations
// and dictionary additions are a processing record (demo-tagmeta).
import { useMemo, useState, type ReactNode } from 'react';
import { Alert as Notice, App as AntApp, Button, Checkbox, Collapse, Input, Segmented, Select, Skeleton, Steps, Tag, Tree, Upload as AntUpload } from 'antd';
import { DownloadOutlined, InboxOutlined } from '@ant-design/icons';
import { AgGridReact } from 'ag-grid-react';
import type { CellValueChangedEvent, ColDef, ICellRendererParams } from 'ag-grid-community';
import { gridTheme } from '../../components/DataGrid';
import { KpiCard } from '../../components/KpiCard';
import { Panel } from '../../components/Panel';
import { button } from '../../config';
import { CFG, type SeriesFile } from '../../data/demo/analytics';
import { tagMetaStore, tagUploadStore, stamp } from '../../data/demo/stores';
import {
  CODE_KEYS, EQUIPMENT, EQUIPMENT_CODES, FIELDS, PLANT, SRC_LABEL, TM, addDictionary, aiInstruction, applyChanges, areaName, autoAssign, codeLabel, equipmentName, exportCsv,
  historyLookup, reviewState, sampleCsv, setReview, tagIssues, templateCsv, toCsv, treeCounts, undoLast, unknownTokens, validateUpload, withEdits,
  type CodeKey, type DictEntry, type FieldKey, type Issue, type ReviewState, type TagListSample, type TagMeta as Tag_, type Upload
} from '../../data/demo/tagMeta';
import { loadDemoSeries, type DemoSeries } from '../../data/demoPlant';
import { loadFile } from '../../data/loaders';
import { useLocalStore } from '../../data/localStore';
import { useAsync } from '../../patterns/common/useAsync';
import { saveFile } from '../../report/save';
import { useApp } from '../../shell/AppContext';
import { useTheme } from '../../theme/ThemeProvider';
import { readTokenNumber } from '../../theme/tokens';
import { useSearchParams } from 'react-router-dom';
import type { DemoScreenProps } from './types';
import './stage4.css';

const STEPS = [
  { key: 'prep', title: '준비', desc: '양식과 AI 지시문' },
  { key: 'upload', title: '자료 올리기', desc: '태그 목록 CSV' },
  { key: 'auto', title: '자동 지정', desc: '출처·신뢰도' },
  { key: 'review', title: '검토·수정', desc: '계층·편집 표' },
  { key: 'export', title: '내보내기', desc: '확정·CSV' }
] as const;
type StepKey = (typeof STEPS)[number]['key'];

interface Ctx {
  sample: TagListSample;
  s: DemoSeries;
  energy: SeriesFile;
}

const download = (name: string, csv: string) => void saveFile(name, new Blob([csv], { type: 'text/csv;charset=utf-8' }));

export function TagMeta({ layout }: DemoScreenProps) {
  const { value, error } = useAsync(async (): Promise<Ctx> => {
    const [sample, s, energy] = await Promise.all([loadFile<TagListSample>('demo/tag-list-sample.json'), loadDemoSeries(), loadFile<SeriesFile>(CFG.files.energy)]);
    return { sample, s, energy };
  }, 'tagmeta');
  const [params, setParams] = useSearchParams();
  const step = (STEPS.some((x) => x.key === params.get('step')) ? params.get('step') : 'prep') as StepKey;
  const go = (k: StepKey) =>
    setParams((p) => {
      const n = new URLSearchParams(p);
      n.set('step', k);
      return n;
    });
  if (error) return layout(<Notice type="error" showIcon message="시연 공장 데이터를 읽지 못했습니다" description={error} />);
  if (!value) return layout(<Skeleton active paragraph={{ rows: 12 }} />);
  return <Wizard ctx={value} step={step} go={go} layout={layout} />;
}

function Wizard({ ctx, step, go, layout }: { ctx: Ctx; step: StepKey; go: (k: StepKey) => void; layout: DemoScreenProps['layout'] }) {
  const upload = useLocalStore(tagUploadStore);
  const rec = useLocalStore(tagMetaStore);
  const lookup = useMemo(() => historyLookup(ctx.sample, { minute: ctx.s, energy: ctx.energy }), [ctx]);
  const auto = useMemo(() => (upload ? autoAssign(upload.rows, rec.dict, lookup) : null), [upload, rec.dict, lookup]);
  const tags = useMemo(() => (auto ? withEdits(auto.tags, rec) : []), [auto, rec]);
  const names = useMemo(() => new Set(tags.map((t) => t.name)), [tags]);
  const issues = useMemo(() => new Map(tags.map((t) => [t.name, tagIssues(t, names)])), [tags, names]);
  const states = useMemo(() => new Map(tags.map((t) => [t.name, reviewState(issues.get(t.name)!, !!rec.review[t.name])])), [tags, issues, rec.review]);
  const i = STEPS.findIndex((x) => x.key === step);
  const done = [...states.values()].filter((s) => s === '확정').length;
  const err = [...states.values()].filter((s) => s === '오류').length;
  const need = !auto && i >= 2;
  const nav = (
    <div className="s4-nav">
      <Button disabled={i === 0} onClick={() => go(STEPS[i - 1].key)}>{button('이전')}</Button>
      <span className="caption">{STEPS[i].title} · {i + 1}/{STEPS.length}</span>
      <Button type="primary" disabled={i === STEPS.length - 1 || (i === 1 && !upload?.rows.length)} onClick={() => go(STEPS[i + 1].key)}>{button('다음')}</Button>
    </div>
  );
  const toolbar = (
    <div className="s4-wizard-bar">
      <Steps size="small" current={i} onChange={(k) => go(STEPS[k].key)} items={STEPS.map((x, k) => ({ title: x.title, description: x.desc, status: k === i ? 'process' : k < i || (k === 1 && upload) ? 'finish' : 'wait' }))} className="s4-steps-bar" />
      <span className="caption s4-progress">
        {tags.length ? <>태그 <strong className="num">{tags.length}</strong>개 · 확정 <strong className="num">{done}</strong> ({Math.round((done / tags.length) * 100)}%) · 오류 있는 태그 <strong className="num">{err}</strong>개</> : '자료를 올리면 진행률이 여기에 나옵니다'}
      </span>
    </div>
  );
  let body: ReactNode;
  if (need) body = <Notice type="info" showIcon message="아직 자료가 없습니다" description="자료 올리기 단계에서 태그 목록 CSV를 올리거나 샘플을 넣으면 자동 지정 결과가 나옵니다." action={<Button onClick={() => go('upload')}>{button('이전')}</Button>} />;
  else if (step === 'prep') body = <Prep ctx={ctx} />;
  else if (step === 'upload') body = <UploadStep ctx={ctx} upload={upload} />;
  else if (step === 'auto') body = <AutoStep tags={tags} sum={auto!.sum} issues={issues} dict={rec.dict} />;
  else if (step === 'review') body = <Review tags={tags} issues={issues} states={states} />;
  else body = <ExportStep tags={tags} issues={issues} states={states} />;
  return layout(
    <div className={`s4-wiz${step === 'review' ? ' s4-wiz--fit' : ''}`}>
      {body}
      {nav}
    </div>,
    { toolbar, bodyMode: step === 'review' && !need ? 'fit' : 'scroll' }
  );
}

// ---------- 1. 준비 ----------

function Prep({ ctx }: { ctx: Ctx }) {
  const ex = ctx.sample.rows.filter((r) => /^CAL1[._-]WR01/i.test(r.tag_name)).slice(0, 2);
  return (
    <div className="dm-page">
      <Guide items={['원본 자료는 Historian 관리 도구의 태그 목록 내보내기 하나면 됩니다. 아래 양식(열 9개)의 CSV로 올립니다.', '공장마다 내보내기 모양이 다르면 아래 AI 지시문과 함께 원본을 사내 언어 모델에 주어 양식으로 바꿉니다. 이름·단위는 원본 그대로 두고 표준화는 자동 지정이 합니다.', '코드 목록은 측정 대상·신호 역할·단위 등 9가지입니다. 자동 지정과 검토는 이 목록의 값만 받습니다.']} />
      <div className="s4-flow s4-flow--5" aria-label="설정 흐름">
        {[['AI', '1. 원본 → 양식', '원본 내보내기를 양식 CSV로'], ['사람', '2. 올리기·검사', '필수 열, 숫자, 코드, 중복'], ['자동', '3. 자동 지정', '이름 해석·공정 계층·규칙·값 통계'], ['사람', '4. 검토·수정', '충돌·낮은 신뢰도·누락만 봄'], ['사람', '5. 확정·내보내기', '표준 메타정보 CSV']].map(([who, t, d]) => (
          <div key={t} className="s4-flow__step">
            <span className={`s4-who s4-who--${who === 'AI' ? 'ai' : who === '사람' ? 'human' : 'auto'}`}>{who}</span>
            <strong>{t}</strong>
            <span className="caption">{d}</span>
          </div>
        ))}
      </div>
      <div className="dm-row">
        <Panel title="업로드 양식" caption={`열 ${TM.uploadColumns.length}개 · UTF-8 CSV`} extra={<Button icon={<DownloadOutlined />} onClick={() => download('DMO-140_태그목록_양식.csv', templateCsv(ex))}>{button('내보내기')}</Button>}>
          <table className="dm-table">
            <thead><tr><th>열</th><th>필수</th><th>설명</th></tr></thead>
            <tbody>
              {TM.uploadColumns.map(([c, req, d]) => (
                <tr key={c}><td><code className="s4-fn">{c}</code></td><td>{req ? <Tag bordered>필수</Tag> : ''}</td><td>{d}</td></tr>
              ))}
            </tbody>
          </table>
          <div className="caption">내보내기는 양식 CSV(예시 2행 포함)를 내려받습니다.</div>
        </Panel>
        <Panel title="AI 지시문" caption="원본을 양식으로 바꿀 때 사내 언어 모델에 함께 줍니다">
          <Input.TextArea readOnly value={aiInstruction(ex)} autoSize={{ minRows: 16, maxRows: 22 }} className="s4-pre" aria-label="AI 지시문" />
          <div className="caption">이 화면은 지시문만 보여 줍니다. 언어 모델을 부르지 않으며, 변환은 사내 환경에서 합니다.</div>
        </Panel>
      </div>
      <Panel title="코드 목록" caption="config/tag-meta.json">
        <Collapse
          size="small"
          items={CODE_KEYS.map((k) => ({
            key: k,
            label: <span>{TM.codeNames[k]} <code className="s4-fn">{k}</code> <span className="caption">· {TM.codes[k].length}개</span></span>,
            children: (
              <div className="s4-codes">
                {TM.codes[k].map(([c, l]) => <span key={c} className="s4-code"><strong>{c}</strong> {l}</span>)}
              </div>
            )
          }))}
        />
      </Panel>
    </div>
  );
}

function Guide({ items }: { items: string[] }) {
  return (
    <div className="dm-hint s4-guide">
      <strong>이 단계에서 할 일</strong>
      <ol>{items.map((x) => <li key={x}>{x}</li>)}</ol>
    </div>
  );
}

// ---------- 2. 자료 올리기 ----------

const decode = (buf: ArrayBuffer) => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('euc-kr').decode(buf);
  }
};

function UploadStep({ ctx, upload }: { ctx: Ctx; upload: Upload | null }) {
  const { message } = AntApp.useApp();
  const put = (u: Upload) => {
    tagUploadStore.set(u);
    if (u.fatal) message.error(u.fatal);
    else message.success(`${u.file}: ${u.rows.length}행 반영, ${u.excluded}행 제외`);
  };
  const errs = upload?.msgs.filter((m) => m.lv === 'err').length ?? 0;
  const warns = upload?.msgs.filter((m) => m.lv === 'warn').length ?? 0;
  return (
    <div className="dm-page">
      <Guide items={['양식 CSV를 아래 칸에 끌어다 놓거나 눌러서 고릅니다. 처음이면 샘플 넣기로 시연 공장의 정리되지 않은 태그 목록(이름·단위 표기가 제각각)을 씁니다.', '올리면 바로 검사합니다. 오류 행은 빠지고, 경고 행은 들어가되 자동 지정 결과에서 다시 봅니다.', '파일은 이 브라우저에서만 읽습니다. 서버나 다른 곳으로 보내지 않습니다.']} />
      <div className="dm-row dm-row--wide-left">
        <Panel
          title="Historian 태그 목록"
          caption={upload ? upload.file : '아직 없음'}
          extra={
            <span className="s4-inline">
              <Button type="primary" onClick={() => put(validateUpload(sampleCsv(ctx.sample), ctx.sample.fileName))}>{button('샘플 넣기')}</Button>
              {upload && <Button onClick={() => tagUploadStore.set(null)}>{button('삭제')}</Button>}
            </span>
          }
        >
          <AntUpload.Dragger
            accept=".csv,text/csv"
            showUploadList={false}
            multiple={false}
            beforeUpload={(file) => {
              void file.arrayBuffer().then((b) => put(validateUpload(decode(b), file.name)));
              return false;
            }}
          >
            <p className="s4-drop-icon"><InboxOutlined /></p>
            <p><strong>{upload ? '다른 파일을 놓으면 바꿉니다' : '양식 CSV를 끌어다 놓거나 눌러서 고르세요'}</strong></p>
            <p className="caption">UTF-8 또는 엑셀 CSV(한글 완성형) 모두 읽습니다</p>
          </AntUpload.Dragger>
          {upload && !upload.fatal && (
            <>
              <div className="dm-kpis dm-kpis--4">
                <KpiCard label="전체 행" value={upload.total} unit="행" />
                <KpiCard label="반영" value={upload.rows.length} unit="행" />
                <KpiCard label="제외 (오류·중복)" value={upload.excluded} unit="행" />
                <KpiCard label="메시지" value={upload.msgs.length} unit="건" footnote={`오류 ${errs} · 경고 ${warns}`} />
              </div>
              <table className="dm-table">
                <thead><tr><th>행</th><th>구분</th><th>내용</th></tr></thead>
                <tbody>
                  {upload.msgs.map((m, k) => (
                    <tr key={k}><td className="n">{m.line}</td><td><span className={`s4-lv s4-lv--${m.lv}`}>{m.lv === 'err' ? '오류' : '경고'}</span></td><td>{m.msg}</td></tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {upload?.fatal && <Notice type="error" showIcon message="파일을 받지 못했습니다" description={upload.fatal} />}
        </Panel>
        <Panel title={upload ? '올린 자료 · 샘플 자료' : '샘플 자료'} caption={`${PLANT.name} · ${ctx.sample.rows.length}행 · ${ctx.sample.exportedAt.replace('T', ' ')} 내보냄`} extra={<Button icon={<DownloadOutlined />} onClick={() => download(ctx.sample.fileName, sampleCsv(ctx.sample))}>{button('내보내기')}</Button>}>
          <div className="caption">내보내기로 샘플 CSV를 내려받아 위 칸에 직접 올려 볼 수도 있습니다. 구역(CAL1·CMP1)의 가상 태그와 전력 계통을 이름 규칙이 섞인 상태로 담았고, 중복 행·숫자 오류 행·주소형 이름(AI_0417)·이력이 없는 태그가 일부러 들어 있습니다.</div>
          <table className="dm-table s4-mini">
            <thead><tr><th>tag_name</th><th>description</th><th>unit</th><th>point_source</th></tr></thead>
            <tbody>
              {(upload?.rows ?? ctx.sample.rows).slice(0, 14).map((r, k) => (
                <tr key={k}><td><code className="s4-fn">{r.tag_name}</code></td><td>{r.description || <span className="caption">(비어 있음)</span>}</td><td>{r.unit || <span className="caption">—</span>}</td><td>{r.point_source}</td></tr>
              ))}
            </tbody>
          </table>
          <div className="caption">앞 14행만 보입니다.</div>
        </Panel>
      </div>
    </div>
  );
}

// ---------- 3. 자동 지정 ----------

const BAND = (conf: number, alt: boolean) => (alt ? 'c' : conf >= TM.highConfidence ? 'h' : conf >= TM.lowConfidence ? 'm' : 'l');

function AutoStep({ tags, sum, issues, dict }: { tags: Tag_[]; sum: ReturnType<typeof autoAssign>['sum']; issues: Map<string, Issue[]>; dict: DictEntry[] }) {
  const n = tags.length;
  const has = (t: Tag_, f: (i: Issue) => boolean) => (issues.get(t.name) ?? []).some(f);
  const okN = tags.filter((t) => !has(t, (i) => i.lv === 'err')).length;
  const unk = unknownTokens(tags);
  const pct = (a: number) => (n ? Math.round((a / n) * 100) : 0);
  const rows = FIELDS.map((f) => {
    const c = { h: 0, m: 0, l: 0, c: 0, e: 0 };
    const src: Record<string, number> = {};
    for (const t of tags) {
      const v = t.f[f.k];
      if (!v) {
        c.e++;
        continue;
      }
      c[BAND(v.conf, !!v.alt)]++;
      src[v.src] = (src[v.src] ?? 0) + 1;
    }
    return { f, c, top: Object.entries(src).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${SRC_LABEL[k as keyof typeof SRC_LABEL]} ${v}`).join(', ') };
  });
  return (
    <div className="dm-page">
      <Guide items={['자동 지정은 태그마다 값을 채우고 값마다 출처와 신뢰도를 붙입니다. 두 출처가 같은 값을 주면 신뢰도가 오르고, 다르면 충돌로 남겨 사람이 고릅니다.', '모르는 이름 조각을 약어 사전에 저장하면 같은 조각이 든 태그가 모두 다시 채워집니다. 사람이 고친 값은 그대로 둡니다.']} />
      <div className="dm-kpis">
        <KpiCard label="태그" value={n} unit="개" />
        <KpiCard label="오류 없이 채워짐" value={okN} unit="개" footnote={`${pct(okN)}%`} />
        <KpiCard label="출처 충돌 태그" value={tags.filter((t) => has(t, (i) => i.msg.includes('출처마다'))).length} unit="개" />
        <KpiCard label="필수 누락 태그" value={tags.filter((t) => has(t, (i) => i.msg.includes('비어 있음'))).length} unit="개" />
        <KpiCard label="낮은 신뢰도 태그" value={tags.filter((t) => has(t, (i) => i.msg.includes('신뢰도 낮음'))).length} unit="개" />
        <KpiCard label="모르는 이름 조각" value={unk.length} unit="종" />
      </div>
      <div className="dm-row">
        <Panel title="처리 단계">
          <ol className="s4-stages">
            <li><strong>태그 목록 읽기</strong><span className="caption">{n}개 · 설명·단위·형식·범위·주기·출처·운영 상태</span></li>
            <li><strong>이름 해석 (약어 사전 {TM.dictionary.length + dict.length}개)</strong><span className="caption">완전 해석 {sum.nameFull} · 일부 {sum.namePart} · 해석 못 함 {sum.nameNone}</span></li>
            <li><strong>설명 해석</strong><span className="caption">설명의 설비 이름·측정 대상·"설정"으로 보강</span></li>
            <li><strong>공정 계층 연결</strong><span className="caption">{sum.assigned}개 ({pct(sum.assigned)}%) · 미배정 {n - sum.assigned}개</span></li>
            <li><strong>데이터 통계 (Historian 최근 24시간)</strong><span className="caption">{sum.withStats}개 · 값 성격 판정, 범위 확인, 미수신·이력 없음</span></li>
            <li><strong>출처 대조</strong><span className="caption">값이 서로 다른 태그 {sum.conflict}개</span></li>
          </ol>
        </Panel>
        <Panel title="모르는 이름 조각" caption="저장하면 약어 사전에 더하고 다시 지정합니다">
          {unk.length ? <UnknownTable unk={unk} /> : <div className="caption">모르는 조각이 없습니다.</div>}
        </Panel>
      </div>
      <Panel title="항목별 채움" caption="신뢰도 분포 · 높음 90% 이상, 낮음 60% 미만">
        <div className="s4-legend caption">
          <span><i className="s4-sw s4-sw--h" />높음</span><span><i className="s4-sw s4-sw--m" />중간</span><span><i className="s4-sw s4-sw--l" />낮음</span><span><i className="s4-sw s4-sw--c" />충돌</span><span><i className="s4-sw s4-sw--e" />비어 있음</span>
        </div>
        <table className="dm-table">
          <thead><tr><th>항목</th><th>필수</th><th className="n">채움</th><th className="s4-col-dist">신뢰도 분포</th><th>주된 출처</th></tr></thead>
          <tbody>
            {rows.map(({ f, c, top }) => (
              <tr key={f.k}>
                <td>{f.l}</td>
                <td>{f.req ? <Tag bordered>필수</Tag> : ''}</td>
                <td className="n">{pct(n - c.e)}%</td>
                <td>
                  <span className="s4-dist" role="img" aria-label={`높음 ${c.h}, 중간 ${c.m}, 낮음 ${c.l}, 충돌 ${c.c}, 비어 있음 ${c.e}`}>
                    {(['h', 'm', 'l', 'c', 'e'] as const).map((k) => <i key={k} className={`s4-sw--${k}`} style={{ width: `${pct(c[k])}%` }} />)}
                  </span>
                </td>
                <td className="caption">{top}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </div>
  );
}

const KIND_LABEL: Record<DictEntry['kind'], string> = { area: '구역', equip: '설비', comp: '부품', prop: '측정 대상', role: '신호 역할', detail: '세부' };

function UnknownTable({ unk }: { unk: ReturnType<typeof unknownTokens> }) {
  const app = useApp();
  const [draft, setDraft] = useState<Record<string, { kind: DictEntry['kind']; v: string }>>({});
  return (
    <table className="dm-table">
      <thead><tr><th>조각</th><th className="n">태그</th><th>예</th><th>종류</th><th>값</th><th /></tr></thead>
      <tbody>
        {unk.map((u) => {
          const d = draft[u.tk] ?? { kind: u.sug?.kind ?? 'equip', v: u.sug?.v ?? '' };
          const set = (p: Partial<typeof d>) => setDraft((x) => ({ ...x, [u.tk]: { ...d, ...p } }));
          const opts = d.kind === 'equip' ? EQUIPMENT.map((e) => ({ value: e.id, label: `${e.id} ${e.name}` })) : d.kind === 'area' ? [{ value: 'CAL1', label: 'CAL1' }, { value: 'CMP1', label: 'CMP1' }] : d.kind === 'prop' ? TM.codes.measured_property.map(([c, l]) => ({ value: c, label: `${c} ${l}` })) : d.kind === 'role' ? TM.codes.signal_role.map(([c, l]) => ({ value: c, label: `${c} ${l}` })) : null;
          return (
            <tr key={u.tk}>
              <td><code className="s4-fn"><strong>{u.tk}</strong></code></td>
              <td className="n">{u.tags.length}</td>
              <td><code className="s4-fn">{u.tags[0].name}</code>{u.sug && <div className="caption">제안: {u.sug.why}</div>}{u.note && <div className="caption">{u.note}</div>}</td>
              <td><Select size="small" value={d.kind} onChange={(kind) => set({ kind, v: '' })} options={Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }))} aria-label={`${u.tk} 종류`} className="s4-sel" /></td>
              <td>{opts ? <Select size="small" showSearch value={d.v || undefined} onChange={(v) => set({ v })} options={opts} placeholder="값" aria-label={`${u.tk} 값`} className="s4-sel s4-sel--wide" /> : <Input size="small" value={d.v} onChange={(e) => set({ v: e.target.value.toUpperCase() })} aria-label={`${u.tk} 값`} />}</td>
              <td>
                <Button size="small" disabled={!d.v} onClick={() => tagMetaStore.set((r) => addDictionary(r, { tk: u.tk, kind: d.kind, v: d.v, note: `${app.user.name} · ${stamp()}` }))}>{button('저장')}</Button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

// ---------- 4. 검토·수정 ----------

const PRESETS: [string, string, (t: Tag_, is: Issue[], s: ReviewState) => boolean][] = [
  ['all', '전체', () => true],
  ['err', '오류', (_, __, s) => s === '오류'],
  ['cf', '출처 충돌', (t) => Object.values(t.f).some((f) => f?.alt)],
  ['lo', '낮은 신뢰도', (_, is) => is.some((i) => i.msg.includes('신뢰도 낮음'))],
  ['cand', '후보', (_, __, s) => s !== '확정'],
  ['done', '확정', (_, __, s) => s === '확정'],
  ['mine', '사람이 수정', (t) => Object.values(t.f).some((f) => f?.src === 'user')]
];
const codeValues = (k: FieldKey): string[] => (k === 'equipment' ? ['', ...EQUIPMENT_CODES] : (CODE_KEYS as string[]).includes(k) ? ['', ...TM.codes[k as CodeKey].map((c) => c[0])] : []);

interface Row {
  id: string;
  st: ReviewState;
  n: number;
  meta: Record<string, string>;
  [k: string]: unknown;
}

function Review({ tags, issues, states }: { tags: Tag_[]; issues: Map<string, Issue[]>; states: Map<string, ReviewState> }) {
  const app = useApp();
  const { message } = AntApp.useApp();
  const { density } = useTheme();
  const rec = useLocalStore(tagMetaStore);
  const [node, setNode] = useState('all');
  const [preset, setPreset] = useState('all');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const counts = useMemo(() => treeCounts(tags, states), [tags, states]);
  const P = PRESETS.find((p) => p[0] === preset)!;
  const shown = tags.filter((t) => {
    const s = states.get(t.name)!;
    if (!P[2](t, issues.get(t.name) ?? [], s)) return false;
    if (node === 'unas' && t.f.area?.v && EQUIPMENT_CODES.includes(t.f.equipment?.v ?? '')) return false;
    if (node.startsWith('area:') && t.f.area?.v !== node.slice(5)) return false;
    if (node.startsWith('eq:') && t.f.equipment?.v !== node.slice(3)) return false;
    const s2 = q.trim().toLowerCase();
    return !s2 || t.name.toLowerCase().includes(s2) || (t.f.description?.v ?? '').toLowerCase().includes(s2);
  });
  const rows: Row[] = shown.map((t) => {
    const is = issues.get(t.name) ?? [];
    const meta: Record<string, string> = {};
    for (const f of FIELDS) {
      const v = t.f[f.k];
      const e = is.find((i) => i.k === f.k && i.lv === 'err');
      meta[f.k] = v?.alt ? 'cf' : e ? 'err' : v?.src === 'user' ? 'user' : v && v.conf < TM.lowConfidence ? 'lo' : '';
    }
    return { id: t.name, st: states.get(t.name)!, n: is.filter((i) => i.lv === (states.get(t.name) === '오류' ? 'err' : 'warn')).length, meta, tag_name: t.name, ...Object.fromEntries(FIELDS.map((f) => [f.k, t.f[f.k]?.v ?? ''])) };
  });
  const ch = readTokenNumber('font-size-body') || 1;
  const cols = useMemo<ColDef<Row>[]>(
    () => [
      { headerName: '상태', field: 'st', width: ch * 6, pinned: 'left', cellRenderer: (p: ICellRendererParams<Row>) => <StateMark s={p.data!.st} n={p.data!.n} /> },
      { headerName: '태그 이름', field: 'tag_name', width: ch * 15, pinned: 'left', cellClass: 's4-mono' },
      ...FIELDS.map<ColDef<Row>>((f) => ({
        headerName: f.l,
        field: f.k,
        width: ch * (f.k === 'description' ? 12 : f.k === 'paired_tag' ? 13 : f.t === 'num' ? 5.5 : 6.5),
        editable: f.t !== 'derived',
        headerTooltip: f.t === 'derived' ? '설비를 고르면 공정 계층에서 정해집니다' : f.req ? '필수' : undefined,
        cellEditor: f.t === 'code' || f.t === 'equip' ? 'agSelectCellEditor' : f.t === 'tag' ? 'agSelectCellEditor' : undefined,
        cellEditorParams: f.t === 'tag' ? { values: ['', ...tags.map((t) => t.name)] } : f.t === 'code' || f.t === 'equip' ? { values: codeValues(f.k) } : undefined,
        cellClassRules: {
          's4-cell--cf': (p) => p.data?.meta[f.k] === 'cf',
          's4-cell--err': (p) => p.data?.meta[f.k] === 'err',
          's4-cell--lo': (p) => p.data?.meta[f.k] === 'lo',
          's4-cell--user': (p) => p.data?.meta[f.k] === 'user'
        },
        tooltipValueGetter: (p) => {
          const t = tags.find((x) => x.name === p.data?.id);
          const v = t?.f[f.k];
          if (!v) return undefined;
          const code = (CODE_KEYS as string[]).includes(f.k) ? ` ${codeLabel(f.k as CodeKey, v.v)}` : f.k === 'equipment' ? ` ${equipmentName(v.v)}` : '';
          return `${v.v}${code} · ${SRC_LABEL[v.src]} ${Math.round(v.conf * 100)}%${v.alt ? ` · 다른 출처: ${v.alt.map((a) => `${SRC_LABEL[a.src]} ${a.v}`).join(', ')}` : ''}`;
        }
      }))
    ],
    [ch, tags]
  );
  const change = (e: CellValueChangedEvent<Row>) => {
    const k = e.colDef.field as FieldKey;
    const v = e.newValue == null ? '' : String(e.newValue);
    tagMetaStore.set((r) => applyChanges(r, tags, [[e.data.id, k, v]], `${e.data.id} ${FIELDS.find((f) => f.k === k)?.l} → ${v || '(비움)'}`, app.user.name, stamp()));
  };
  const blocked = new Set([...issues.entries()].filter(([, is]) => is.some((i) => i.lv === 'err')).map(([n]) => n));
  const confirm = (on: boolean) => {
    const r = setReview(rec, sel, on, blocked, app.user.name, stamp());
    tagMetaStore.set(r.rec);
    message.info(on ? `${r.done}개 확정${r.skipped ? ` · 오류가 있는 ${r.skipped}개는 건너뜀` : ''}` : `${r.done}개를 후보로 되돌림`);
  };
  const last = rec.log[rec.log.length - 1];
  const cur = tags.find((t) => t.name === active) ?? tags.find((t) => t.name === shown[0]?.name) ?? null;
  const treeData = [
    {
      key: 'all',
      title: `${PLANT.name} (${tags.length})`,
      children: [
        ...[...counts.areas.entries()].map(([a, A]) => ({
          key: `area:${a}`,
          title: <TreeLabel name={a} c={A.c} />,
          children: [...A.eq.entries()].map(([e, E]) => ({ key: `eq:${e}`, title: <TreeLabel name={`${e} ${equipmentName(e)}`} c={E} /> }))
        })),
        { key: 'unas', title: <TreeLabel name="미배정" c={counts.unassigned} /> }
      ]
    }
  ];
  return (
    <div className="s4-review">
      <Panel className="s4-tree" title="공정 계층" caption="확정/전체 · 오류">
        <Tree treeData={treeData} defaultExpandAll selectedKeys={[node]} onSelect={(k) => setNode(String(k[0] ?? 'all'))} blockNode />
      </Panel>
      <Panel className="s4-gridpanel">
        <div className="s4-gtool">
          <Input.Search size="small" placeholder="태그 이름·설명 검색" value={q} onChange={(e) => setQ(e.target.value)} allowClear className="s4-search" aria-label="검색" />
          <Segmented size="small" value={preset} onChange={(v) => setPreset(String(v))} options={PRESETS.map(([k, l, f]) => ({ value: k, label: `${l} ${tags.filter((t) => f(t, issues.get(t.name) ?? [], states.get(t.name)!)).length}` }))} />
          <span className="panel__spacer" />
          <Button size="small" disabled={!last} onClick={() => tagMetaStore.set(undoLast)} title={last ? `되돌릴 변경: ${last.label}` : '되돌릴 변경이 없습니다'}>{button('되돌리기')}</Button>
          <Button size="small" disabled={!sel.length} onClick={() => confirm(false)}>{button('취소')}</Button>
          <Button size="small" type="primary" disabled={!sel.length} onClick={() => confirm(true)}>{button('확인')}</Button>
        </div>
        <div className="s4-legend caption">
          <span><i className="s4-cellmark s4-cell--cf" />출처끼리 값이 다름</span>
          <span><i className="s4-cellmark s4-cell--err" />오류</span>
          <span><i className="s4-cellmark s4-cell--lo" />신뢰도 낮음</span>
          <span><i className="s4-cellmark s4-cell--user" />사람이 지정</span>
          <span>셀을 두 번 눌러 고칩니다 · 고른 행 확인 = 확정, 취소 = 후보로 · {sel.length}개 고름{last ? ` · 마지막 변경: ${last.label} (${last.by})` : ''}</span>
        </div>
        <div className="s4-grid" role="region" aria-label="태그 메타정보 편집 표">
          <AgGridReact<Row>
            key={density}
            theme={gridTheme}
            columnDefs={cols}
            rowData={rows}
            getRowId={(p) => p.data.id}
            rowSelection={{ mode: 'multiRow', checkboxes: true, headerCheckbox: true }}
            selectionColumnDef={{ pinned: 'left' }}
            onSelectionChanged={(e) => setSel(e.api.getSelectedRows().map((r) => r.id))}
            onCellValueChanged={change}
            onCellFocused={(e) => {
              const r = e.rowIndex != null ? e.api.getDisplayedRowAtIndex(e.rowIndex) : null;
              if (r?.data) setActive(r.data.id);
            }}
            onRowClicked={(e) => e.data && setActive(e.data.id)}
            singleClickEdit={false}
            stopEditingWhenCellsLoseFocus
            tooltipShowDelay={400}
            suppressFieldDotNotation
          />
        </div>
      </Panel>
      <Panel className="s4-detail" title="태그 상세" caption={cur ? undefined : '행을 고르세요'}>
        {cur && <Detail t={cur} is={issues.get(cur.name) ?? []} st={states.get(cur.name)!} />}
      </Panel>
    </div>
  );
}

function TreeLabel({ name, c }: { name: string; c: { n: number; done: number; err: number } }) {
  return (
    <span className="s4-tl">
      <span>{name}</span>
      <span className="caption num">{c.done}/{c.n}{c.err ? ` · 오류 ${c.err}` : ''}</span>
    </span>
  );
}

function StateMark({ s, n }: { s: ReviewState; n: number }) {
  return <span className={`s4-state s4-state--${s === '확정' ? 'done' : s === '오류' ? 'err' : s === '확인' ? 'chk' : 'cand'}`}>{s}{n && s !== '확정' && s !== '후보' ? ` ${n}` : ''}</span>;
}

function Detail({ t, is, st }: { t: Tag_; is: Issue[]; st: ReviewState }) {
  const s = t.stats;
  return (
    <div className="s4-det">
      <div><code className="s4-fn"><strong>{t.name}</strong></code> <StateMark s={st} n={is.length} /></div>
      <div className="caption">{t.f.description?.v ?? '(설명 없음)'}</div>
      {is.length > 0 && (
        <ul className="s4-issues">
          {is.map((i, k) => <li key={k}><span className={`s4-lv s4-lv--${i.lv}`}>{i.lv === 'err' ? '오류' : '경고'}</span> {i.msg}</li>)}
        </ul>
      )}
      <table className="dm-table s4-dettable">
        <thead><tr><th>항목</th><th>값</th><th>출처 · 신뢰도</th></tr></thead>
        <tbody>
          {FIELDS.map((f) => {
            const v = t.f[f.k];
            const label = v ? ((CODE_KEYS as string[]).includes(f.k) ? codeLabel(f.k as CodeKey, v.v) : f.k === 'equipment' ? equipmentName(v.v) : f.k === 'area' ? areaName(v.v) : '') : '';
            return (
              <tr key={f.k}>
                <td>{f.l}</td>
                <td>{v ? <><span className="num">{v.v}</span>{label && label !== v.v ? <span className="caption"> {label}</span> : null}</> : <span className="caption">—</span>}</td>
                <td>
                  {v && (
                    <span className="s4-src">
                      <span className="s4-conf" role="img" aria-label={`신뢰도 ${Math.round(v.conf * 100)}%`}><i className={`s4-sw--${BAND(v.conf, !!v.alt)}`} style={{ width: `${Math.round(v.conf * 100)}%` }} /></span>
                      <span className="caption">{SRC_LABEL[v.src]}{v.also ? ` + ${v.also.map((x) => SRC_LABEL[x]).join(', ')}` : ''} {Math.round(v.conf * 100)}%</span>
                    </span>
                  )}
                  {v?.alt && <div className="caption">다른 출처: {v.alt.map((a) => `${SRC_LABEL[a.src]} ${a.v}${a.note ? ` (${a.note})` : ''}`).join(' · ')}</div>}
                  {v?.note && !v.alt && <div className="caption">{v.note}</div>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="caption">
        {s === undefined ? 'Historian 이력: 이 이름으로 찾지 못함' : s === null ? 'Historian 이력: 없음 (목록에만 있음)' : s.got ? `최근 값 ${s.got}/${s.n}개 · 최소 ${round1(s.min)} · 평균 ${round1(s.mean)} · 최대 ${round1(s.max)}${s.missingFrom != null ? ' · 지금 미수신' : ''}` : `최근 ${s.n}개 모두 미수신`}
      </div>
    </div>
  );
}
const round1 = (v: number) => (Math.round(v * 10) / 10).toLocaleString('ko-KR');

// ---------- 5. 내보내기 ----------

function ExportStep({ tags, issues, states }: { tags: Tag_[]; issues: Map<string, Issue[]>; states: Map<string, ReviewState> }) {
  const app = useApp();
  const { message } = AntApp.useApp();
  const rec = useLocalStore(tagMetaStore);
  const [all, setAll] = useState(false);
  const n = tags.length;
  const done = tags.filter((t) => states.get(t.name) === '확정').length;
  const ready = tags.filter((t) => ['후보', '확인'].includes(states.get(t.name)!));
  const err = tags.filter((t) => states.get(t.name) === '오류').length;
  const byArea = new Map<string, { n: number; d: number; e: number }>();
  for (const t of tags) {
    const a = t.f.area?.v ? `${t.f.area.v} ${areaName(t.f.area.v)}` : '(미배정)';
    const x = byArea.get(a) ?? { n: 0, d: 0, e: 0 };
    x.n++;
    if (states.get(t.name) === '확정') x.d++;
    if (states.get(t.name) === '오류') x.e++;
    byArea.set(a, x);
  }
  const left = new Map<string, { lv: string; n: number }>();
  for (const is of issues.values()) for (const i of is) {
    const k = `${i.lv}|${i.msg.replace(/'[^']*'/g, "'…'").replace(/\(.*\)/, '').replace(/\d+(\.\d+)?/g, '…')}`;
    left.set(k, { lv: i.lv, n: (left.get(k)?.n ?? 0) + 1 });
  }
  const csv = exportCsv(tags, rec.review, all);
  const blocked = new Set([...issues.entries()].filter(([, is]) => is.some((i) => i.lv === 'err')).map(([x]) => x));
  return (
    <div className="dm-page">
      <Guide items={['확정한 태그만 표준 메타정보로 내보냅니다. 후보 포함을 고르면 후보도 함께 나갑니다(review_status 열로 구분).', '오류가 있는 태그는 확정할 수 없습니다. 검토·수정으로 돌아가 고치세요.']} />
      <div className="dm-kpis dm-kpis--4">
        <KpiCard label="전체 태그" value={n} unit="개" />
        <KpiCard label="확정" value={done} unit="개" footnote={`${n ? Math.round((done / n) * 100) : 0}%`} />
        <KpiCard label="오류 없는 후보" value={ready.length} unit="개" footnote="바로 확정 가능" />
        <KpiCard label="오류 있는 태그" value={err} unit="개" />
      </div>
      <div className="dm-row">
        <Panel title="구역별 진행" extra={<Button type="primary" disabled={!ready.length} onClick={() => {
          const r = setReview(rec, ready.map((t) => t.name), true, blocked, app.user.name, stamp());
          tagMetaStore.set(r.rec);
          message.info(`${r.done}개 확정`);
        }}>{button('확인')}</Button>}>
          <div className="caption">확인은 오류 없는 후보 {ready.length}개를 한 번에 확정합니다.</div>
          <table className="dm-table">
            <thead><tr><th>구역</th><th className="n">태그</th><th className="n">확정</th><th className="n">오류</th><th className="s4-col-dist">확정률</th></tr></thead>
            <tbody>
              {[...byArea.entries()].sort().map(([a, x]) => (
                <tr key={a}>
                  <td>{a}</td><td className="n">{x.n}</td><td className="n">{x.d}</td><td className="n">{x.e || ''}</td>
                  <td><span className="s4-dist"><i className="s4-sw--h" style={{ width: `${Math.round((x.d / x.n) * 100)}%` }} /></span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <Panel title="남은 확인 사항" caption="같은 종류끼리 묶음">
          <table className="dm-table">
            <thead><tr><th>구분</th><th>내용 (예)</th><th className="n">태그</th></tr></thead>
            <tbody>
              {[...left.entries()].sort((a, b) => (a[1].lv > b[1].lv ? 1 : -1) || b[1].n - a[1].n).slice(0, 10).map(([k, v]) => (
                <tr key={k}><td><span className={`s4-lv s4-lv--${v.lv}`}>{v.lv === 'err' ? '오류' : '경고'}</span></td><td>{k.split('|')[1]}</td><td className="n">{v.n}</td></tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>
      <Panel
        title="내보내기"
        caption={`표준 메타정보 CSV · ${all ? '전체' : '확정만'} ${csv.split('\r\n').length - 1}행`}
        extra={
          <span className="s4-inline">
            <Checkbox checked={all} onChange={(e) => setAll(e.target.checked)}>후보 포함</Checkbox>
            <Button type="primary" icon={<DownloadOutlined />} onClick={() => download(`DMO-140_태그메타정보_${all ? '전체' : '확정'}.csv`, csv)}>{button('내보내기')}</Button>
          </span>
        }
      >
        <pre className="s4-pre s4-pre--box">{csv.replace(/^﻿/, '').split('\r\n').slice(0, 6).join('\n')}</pre>
        <div className="s4-inline">
          <span className="caption">변경 기록 {rec.log.length}건 · 약어 사전 추가 {rec.dict.length}개 (처리 기록)</span>
          <Button icon={<DownloadOutlined />} disabled={!rec.log.length} onClick={() => download('DMO-140_변경기록.csv', toCsv([['시각', '사람', '변경', '태그', '항목', '이전', '이후'], ...rec.log.flatMap((op) => op.items.map((it) => [op.at, op.by, op.label, it.tag, it.k === '__review' ? '확정' : it.k, it.old ?? '', it.nw ?? '']))]))}>{button('내보내기')}</Button>
        </div>
      </Panel>
    </div>
  );
}
