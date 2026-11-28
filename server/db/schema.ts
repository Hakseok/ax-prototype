// Relational schema for DB mode (docs/data-model.md 7, D-75, PostgreSQL since D-79). One spec drives the DDL, the seed
// and the reader, so the three cannot drift. Every table keeps `seq`, the record's position in its
// source document, so documents come back in the same order the generator wrote them.

export type ColType = 'str' | 'text' | 'int' | 'bigint' | 'float' | 'bool' | 'date' | 'datetime' | 'json';

export interface Col {
  /** Key in the JSON record. */
  key: string;
  type: ColType;
  /** Column name; defaults to snake_case of key. */
  col?: string;
  /** NVARCHAR length for str. */
  len?: number;
  /** Primary key column. */
  pk?: boolean;
  /** The key is left out of the record when the value is null (the generator omits it). */
  omitNull?: boolean;
  /** A [min, max] pair stored as two columns `<col>_min` and `<col>_max`. */
  pair?: boolean;
}

/** A list inside a record, stored as a child table keyed by the parent id and position. */
export interface ChildList {
  key: string;
  table: string;
  /** Scalar list: one value column. */
  value?: Col;
  /** Object list: one column per object key. */
  cols?: Col[];
}

export interface TableSpec {
  table: string;
  cols: Col[];
  children?: ChildList[];
  /** Index on these columns (for the per-site and per-period reads). */
  index?: string[];
  note: string;
}

export const snake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
export const colName = (c: Col) => c.col ?? snake(c.key);

const id = (len: number): Col => ({ key: 'id', type: 'str', len, pk: true });
const ref = (key: string, len: number): Col => ({ key, type: 'str', len });
const site = ref('siteId', 8);
const line = ref('lineId', 16);
const equip = ref('equipmentId', 24);
const product = ref('productId', 24);
const customer = ref('customerId', 16);
const logCols: Col[] = [
  { key: 'at', type: 'datetime' },
  ref('userId', 24),
  { key: 'action', type: 'str', len: 40 },
  { key: 'note', type: 'text' }
];

export const TABLES: TableSpec[] = [
  {
    table: 'site',
    note: '사업장',
    cols: [id(8), { key: 'name', type: 'str', len: 40 }, { key: 'region', type: 'str', len: 40 }, { key: 'profile', type: 'str', len: 200 },
      { key: 'shiftPattern', type: 'str', len: 20 }, { key: 'contractPowerKw', type: 'int' }, { key: 'order', type: 'int', col: 'sort_order' }],
    children: [{ key: 'energy', table: 'site_energy', value: { key: 'energy', type: 'str', len: 20 } }]
  },
  {
    table: 'line',
    note: '라인',
    cols: [id(16), site, { key: 'name', type: 'str', len: 60 }, { key: 'process', type: 'str', len: 40 }, { key: 'machines', type: 'int' },
      { key: 'idealRatePerHour', type: 'int' }, { key: 'crew', type: 'int' }, { key: 'constrained', type: 'bool' },
      { key: 'parallel', type: 'bool', col: 'is_parallel' }, { key: 'order', type: 'int', col: 'sort_order' }]
  },
  {
    table: 'equipment',
    note: '설비',
    cols: [id(24), site, line, { key: 'name', type: 'str', len: 60 }, { key: 'type', type: 'str', len: 30 }, { key: 'monitored', type: 'bool' },
      ref('collectorId', 24), { key: 'ratedKw', type: 'int' }, { key: 'installedOn', type: 'date' }],
    index: ['site_id']
  },
  {
    table: 'sensor',
    note: '센서 태그. 정상 범위는 normal_min~normal_max',
    cols: [id(32), equip, { key: 'signal', type: 'str', len: 30 }, { key: 'name', type: 'str', len: 40 }, { key: 'unit', type: 'str', len: 16 },
      { key: 'normal', type: 'float', pair: true }]
  },
  {
    table: 'product',
    note: '제품',
    cols: [id(24), { key: 'name', type: 'str', len: 60 }, site, customer],
    children: [{ key: 'lines', table: 'product_line', value: line }]
  },
  { table: 'mold', note: '금형', cols: [id(24), site, line, product, { key: 'name', type: 'str', len: 60 }, { key: 'designShots', type: 'int' }] },
  { table: 'customer', note: '고객사(가상 이름)', cols: [id(16), { key: 'name', type: 'str', len: 40 }] },
  {
    table: 'collector',
    note: '수집기',
    cols: [id(24), site, line, { key: 'name', type: 'str', len: 60 }],
    children: [{ key: 'equipmentIds', table: 'collector_equipment', value: equip }]
  },
  {
    table: 'app_user',
    note: '사용자(가상). 사업장 권한은 app_user_site',
    cols: [id(24), { key: 'name', type: 'str', len: 40 }, { key: 'role', type: 'str', len: 20 }, { key: 'permission', type: 'str', len: 10 },
      { key: 'department', type: 'str', len: 40 }],
    children: [{ key: 'sites', table: 'app_user_site', value: site }]
  },
  {
    table: 'unit_cost',
    note: '단가(시연용). 변경 이력은 unit_cost_version',
    cols: [id(48), { key: 'name', type: 'str', len: 60 }, { key: 'unit', type: 'str', len: 16 }, { key: 'group', type: 'str', len: 20, col: 'cost_group' },
      { key: 'value', type: 'bigint' }],
    children: [{
      key: 'versions', table: 'unit_cost_version',
      cols: [{ key: 'validFrom', type: 'date' }, { key: 'value', type: 'bigint' }, { key: 'changedAt', type: 'datetime' },
        { key: 'changedBy', type: 'str', len: 40 }, { key: 'note', type: 'text' }]
    }]
  },
  {
    table: 'production_shift',
    note: '교대별 생산 실적. 불량 유형별 수량은 업종마다 달라 JSON',
    cols: [{ key: 'date', type: 'date', col: 'work_date' }, { key: 'shift', type: 'str', len: 4 }, site, line, product,
      { key: 'calendarMin', type: 'float' }, { key: 'plannedStopMin', type: 'float' }, { key: 'missingMin', type: 'float' },
      { key: 'breakdownMin', type: 'float' }, { key: 'changeoverMin', type: 'float' }, { key: 'minorStopMin', type: 'float' },
      { key: 'minorStopCount', type: 'int' }, { key: 'plannedQty', type: 'int' }, { key: 'totalQty', type: 'int' }, { key: 'goodQty', type: 'int' },
      { key: 'scrapQty', type: 'int' }, { key: 'reworkQty', type: 'int' }, { key: 'startupDefectQty', type: 'int' },
      { key: 'defects', type: 'json' }, { key: 'running', type: 'int' }],
    index: ['site_id', 'work_date']
  },
  {
    table: 'downtime_event',
    note: '비가동 기록',
    cols: [id(24), site, line, equip, { key: 'start', type: 'datetime', col: 'start_at' }, { key: 'end', type: 'datetime', col: 'end_at' },
      { key: 'category', type: 'str', len: 20 }, { key: 'causeCode', type: 'str', len: 16 }, { key: 'cause', type: 'str', len: 40 },
      { key: 'shiftKey', type: 'str', len: 24 }],
    index: ['site_id']
  },
  {
    table: 'lot',
    note: '로트. 공정 조건(params)과 불량 유형(defects)은 공정마다 달라 JSON',
    cols: [id(32), site, line, product, { key: 'date', type: 'date', col: 'work_date' }, { key: 'shift', type: 'str', len: 4 }, equip,
      ref('moldId', 24), { key: 'materialLot', type: 'str', len: 32 }, { key: 'qty', type: 'int' }, { key: 'defectQty', type: 'int' },
      { key: 'defects', type: 'json' }, { key: 'params', type: 'json' }, customer, { key: 'shippedOn', type: 'date' }, { key: 'stockQty', type: 'int' }],
    index: ['site_id', 'work_date']
  },
  {
    table: 'work_order',
    note: '정비 작업 지시. 처리 이력은 work_order_log',
    cols: [id(24), site, line, equip, { key: 'type', type: 'str', len: 8, col: 'wo_type' }, { key: 'stage', type: 'str', len: 16 },
      { key: 'title', type: 'str', len: 80 }, { key: 'failureMode', type: 'str', len: 40 }, { key: 'requestedAt', type: 'datetime' },
      ref('requestedBy', 24), { key: 'approvedAt', type: 'datetime' }, { key: 'startedAt', type: 'datetime' }, { key: 'completedAt', type: 'datetime' },
      { key: 'laborHours', type: 'float' }, { key: 'partsKrw', type: 'bigint' }, ref('aiResultId', 32), { key: 'avoidedDowntimeMin', type: 'int' }],
    children: [{ key: 'log', table: 'work_order_log', cols: logCols }],
    index: ['site_id']
  },
  {
    table: 'claim',
    note: '고객 클레임(가상)',
    cols: [id(24), customer, product, site, { key: 'receivedAt', type: 'datetime' }, { key: 'defectType', type: 'str', len: 30 },
      { key: 'qty', type: 'int' }, { key: 'stage', type: 'str', len: 16 }, { key: 'title', type: 'str', len: 80 }, { key: 'costKrw', type: 'bigint' },
      { key: 'scenario', type: 'str', len: 16, omitNull: true }],
    children: [{ key: 'lotIds', table: 'claim_lot', value: ref('lotId', 32) }, { key: 'log', table: 'claim_log', cols: logCols }]
  },
  {
    table: 'delivery',
    note: '일별 납품',
    cols: [{ key: 'date', type: 'date', col: 'delivery_date' }, site, product, customer, { key: 'qty', type: 'int' }, { key: 'shipments', type: 'int' },
      { key: 'lateShipments', type: 'int' }, { key: 'returnedQty', type: 'int' }]
  },
  {
    table: 'alert',
    note: '알림. 처리 이력은 alert_log',
    cols: [id(24), line, equip, { key: 'value', type: 'float', col: 'measured_value' }, { key: 'threshold', type: 'float' }, { key: 'unit', type: 'str', len: 16 },
      ref('assignee', 24), { key: 'ackAt', type: 'datetime' }, { key: 'closedAt', type: 'datetime' }, ref('aiResultId', 32),
      { key: 'scenario', type: 'str', len: 16 }, { key: 'state', type: 'str', len: 16 }, { key: 'occurredAt', type: 'datetime' },
      { key: 'grade', type: 'str', len: 16 }, { key: 'source', type: 'str', len: 16 }, site, { key: 'target', type: 'str', len: 80 },
      { key: 'title', type: 'str', len: 80 }, { key: 'detail', type: 'str', len: 200 }],
    children: [{ key: 'log', table: 'alert_log', cols: logCols }]
  },
  {
    table: 'ai_result',
    note: '가상 AI 엔진 결과와 사람의 채택·기각(decision)',
    cols: [id(32), line, equip, product, { key: 'level', type: 'str', len: 16 }, { key: 'scenario', type: 'str', len: 16 },
      { key: 'decision', type: 'json' }, { key: 'kind', type: 'str', len: 30 }, { key: 'generatedAt', type: 'datetime' }, site,
      { key: 'confidence', type: 'float' }, { key: 'conclusion', type: 'str', len: 200 }, { key: 'model', type: 'json' }]
  },
  {
    table: 'collector_status',
    note: '수집기 상태. missing_from이 있으면 그 시각부터 미수신',
    cols: [{ key: 'collectorId', type: 'str', len: 24, pk: true }, site, line, { key: 'status', type: 'str', len: 8 },
      { key: 'lastSeen', type: 'datetime' }, { key: 'missingFrom', type: 'datetime' }]
  },
  {
    table: 'comm_node',
    note: '통신 노드(D-84): 본사 수집 서버, 사업장 WAN 라우터, 수집 PC(이중화 역할), 설비 통신 끝점(프로토콜·태그 수·폴링 주기). 주소는 가상 사설 IP',
    cols: [id(24), { key: 'type', type: 'str', len: 8, col: 'node_type' }, { ...site, omitNull: true }, { ...line, omitNull: true },
      { ...ref('collectorId', 24), omitNull: true }, { key: 'name', type: 'str', len: 60 }, { key: 'ip', type: 'str', len: 16 },
      { key: 'protocol', type: 'str', len: 24, omitNull: true }, { key: 'tags', type: 'int', col: 'tag_count', omitNull: true },
      { key: 'cycleMs', type: 'int', omitNull: true }, { key: 'role', type: 'str', len: 12, omitNull: true },
      { key: 'configVersion', type: 'str', len: 8, omitNull: true }, { key: 'certDays', type: 'int', omitNull: true }]
  },
  {
    table: 'comm_event',
    note: '통신 이벤트(D-84). kind는 원래 분류(장애·지연·경고·정보·중단), 4단계 대응은 src/data/commMonitor.ts. end_at이 없으면 발생 중',
    cols: [id(16), { key: 'at', type: 'datetime', col: 'occurred_at' }, { key: 'endAt', type: 'datetime' }, site, { ...line, omitNull: true },
      ref('nodeId', 24), { key: 'kind', type: 'str', len: 8 }, { key: 'title', type: 'str', len: 40 }, { key: 'detail', type: 'str', len: 200 },
      { key: 'value', type: 'float', omitNull: true }],
    index: ['site_id']
  },
  {
    table: 'demo_lot',
    note: '시연 공장 카렌다 1라인 로트(D-82): MES 실적·QMS 검사·Historian 로트 평균·EMS 로트 전력. 진행 중 로트는 end_at·quality가 NULL',
    cols: [id(32), { key: 'workOrder', type: 'str', len: 32 }, ref('productId', 16), { key: 'start', type: 'datetime', col: 'start_at' },
      { key: 'end', type: 'datetime', col: 'end_at' }, { key: 'status', type: 'str', len: 10 }, { key: 'shift', type: 'str', len: 4 },
      { key: 'materialLot', type: 'str', len: 32 }, { key: 'moisturePct', type: 'float' }, { key: 'kg', type: 'float' }, { key: 'runMin', type: 'int' },
      { key: 'microStops', type: 'int' }, { key: 'microStopMin', type: 'int' }, { key: 'batches', type: 'float' }, { key: 'kwhPerBatch', type: 'float' },
      { key: 'params', type: 'json' }, { key: 'quality', type: 'json' }, { key: 'energy', type: 'json' }]
  },
  {
    table: 'demo_stop',
    note: '시연 공장 카렌다 1라인 정지(D-82): MES 비가동 기록과 Historian 속도 신호로만 찾은 짧은 정지(source). 진행 중이면 end_at NULL',
    cols: [id(32), { key: 'start', type: 'datetime', col: 'start_at' }, { key: 'end', type: 'datetime', col: 'end_at' },
      { key: 'reason', type: 'str', len: 16 }, { key: 'planned', type: 'bool' }, { key: 'source', type: 'str', len: 12 }, ref('lotId', 32)]
  },
  {
    table: 'app_document',
    note: '설정 문서(AX 기준선·투자, 데이터 목록 등) 원문 JSON',
    cols: [{ key: 'path', type: 'str', len: 120, pk: true }, { key: 'body', type: 'json' }]
  },
  {
    table: 'ts_file',
    note: 'InfluxDB 시계열 묶음의 목록: 측정값, 시작 시각, 간격, 길이',
    cols: [{ key: 'path', type: 'str', len: 120, pk: true }, { key: 'bucket', type: 'str', len: 40 }, { key: 'measurement', type: 'str', len: 40 },
      { key: 'scopeTag', type: 'str', len: 20 }, { key: 'scope', type: 'str', len: 24 }, { key: 'from', type: 'datetime', col: 'from_at' },
      { key: 'length', type: 'int', col: 'slot_count' }, { key: 'stepMin', type: 'int' }, { key: 'header', type: 'json' }]
  },
  {
    table: 'ts_series',
    note: 'InfluxDB 시리즈(태그 조합)와 원값 배율',
    cols: [{ key: 'path', type: 'str', len: 120 }, { key: 'key', type: 'str', len: 60, col: 'series_key' }, { key: 'tags', type: 'json' },
      { key: 'scale', type: 'int' }],
    index: ['path']
  }
];

export const tableByName = new Map(TABLES.map((t) => [t.table, t]));

const sqlType = (c: Col): string => {
  switch (c.type) {
    case 'str': return `VARCHAR(${c.len ?? 100})`;
    case 'text': return 'TEXT';
    case 'int': return 'INTEGER';
    case 'bigint': return 'BIGINT';
    case 'float': return 'DOUBLE PRECISION';
    case 'bool': return 'BOOLEAN';
    case 'date': return 'DATE';
    case 'datetime': return 'TIMESTAMP(0)';
    // JSON (not JSONB) keeps the key order the generator wrote, e.g. defect types in display order.
    case 'json': return 'JSON';
  }
};

/** Physical columns of a spec column (a pair becomes two). */
export const physical = (c: Col): { name: string; type: string }[] =>
  c.pair
    ? [{ name: `${colName(c)}_min`, type: sqlType(c) }, { name: `${colName(c)}_max`, type: sqlType(c) }]
    : [{ name: colName(c), type: sqlType(c) }];

const parentKey = (t: TableSpec) => t.cols.find((c) => c.pk);
const q = (name: string) => `"${name}"`;
const lit = (text: string) => `'${text.replace(/'/g, "''")}'`;

/** DDL for every table, children included. Re-running drops and recreates (demo seed only). */
export function ddl(): string[] {
  const out: string[] = [];
  for (const t of TABLES) for (const ch of t.children ?? []) out.push(`DROP TABLE IF EXISTS ${q(ch.table)};`);
  for (const t of TABLES) out.push(`DROP TABLE IF EXISTS ${q(t.table)} CASCADE;`);
  for (const t of TABLES) {
    const pk = parentKey(t);
    const lines = ['"seq" INTEGER NOT NULL'];
    for (const c of t.cols) for (const p of physical(c)) lines.push(`${q(p.name)} ${p.type} ${c.pk ? 'NOT NULL' : 'NULL'}`);
    lines.push(`CONSTRAINT ${q(`pk_${t.table}`)} PRIMARY KEY (${q(pk ? colName(pk) : 'seq')})`);
    out.push(`CREATE TABLE ${q(t.table)} (\n  ${lines.join(',\n  ')}\n);`);
    out.push(`COMMENT ON TABLE ${q(t.table)} IS ${lit(t.note)};`);
    if (t.index) out.push(`CREATE INDEX ${q(`ix_${t.table}_${t.index.join('_')}`)} ON ${q(t.table)} (${t.index.map(q).join(', ')}, "seq");`);
    for (const ch of t.children ?? []) {
      if (!pk) throw new Error(`${t.table}: child list needs a primary key`);
      const fk = `${t.table}_${colName(pk)}`;
      const cols = [`${q(fk)} ${physical(pk)[0].type} NOT NULL`, '"pos" INTEGER NOT NULL'];
      for (const c of ch.value ? [ch.value] : ch.cols ?? []) for (const p of physical(c)) cols.push(`${q(p.name)} ${p.type} NULL`);
      cols.push(`CONSTRAINT ${q(`pk_${ch.table}`)} PRIMARY KEY (${q(fk)}, "pos")`);
      cols.push(`CONSTRAINT ${q(`fk_${ch.table}`)} FOREIGN KEY (${q(fk)}) REFERENCES ${q(t.table)} (${q(colName(pk))})`);
      out.push(`CREATE TABLE ${q(ch.table)} (\n  ${cols.join(',\n  ')}\n);`);
    }
  }
  return out;
}
