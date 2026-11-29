// Processing records of the demo plant analytics (D-82). People's decisions are shared records:
// in DB mode they are saved in PostgreSQL app_state (D-77), in file mode in the browser.
//   demo-recs      DMO-090 개선 제안: 채택 · 보류 · 기각 (사유, 사람, 시각)
//   demo-findings  DMO-050·060 분석 결과(원인 후보, 권장 조건) 판정
//   demo-tasks     DMO-100 개선 과제: 단계, 결정, 연습 문제 답, 완료 여부
import { createLocalStore } from '../localStore';
import { NOW, formatDateTime } from '../time';
import type { RecDecision } from './analytics';
import type { InvDecision } from './investigate';
import { EMPTY_RECORD, type TagMetaRecord, type Upload } from './tagMeta';

export const recDecisionStore = createLocalStore<Record<string, RecDecision>>('demo-recs', {}, { shared: true });
export const findingStore = createLocalStore<Record<string, RecDecision>>('demo-findings', {}, { shared: true });

export type TaskType = 'quality' | 'golden' | 'energy';
export interface Task {
  id: string;
  type: TaskType;
  title: string;
  step: number;
  /** Steps whose decisions are complete. */
  done: number[];
  /** Decisions by key (see src/data/demo/tasks.ts). */
  data: Record<string, unknown>;
  /** Practice answers by step. */
  quiz: Record<number, number>;
  practice: boolean;
  finished?: boolean;
  created: string;
  updated: string;
  by: string;
  /** Recommendation the task was opened from. */
  from?: string;
}
export const demoTaskStore = createLocalStore<Task[]>('demo-tasks', [], { shared: true });

/** Records are stamped at the fixed demo "now" (D-12), never the system clock. */
export const stamp = () => formatDateTime(NOW);

export const decideRec = (store: typeof recDecisionStore, id: string, status: RecDecision['status'], reason: string, by: string) =>
  store.set((prev) => ({ ...prev, [id]: { status, reason, by, at: stamp() } }));
export const undoRec = (store: typeof recDecisionStore, id: string) =>
  store.set((prev) => {
    const next = { ...prev };
    delete next[id];
    return next;
  });

// ---- stage 4 (D-83) ----
//   demo-investigations  DMO-120 AI 선제 조사: 채택(고른 권장 조치)·기각(사유), 사람, 시각
//   demo-tagmeta         DMO-140 태그 메타정보: 사람의 수정·확정·약어 사전 추가와 변경 기록
// Per viewer, in the browser only (not processing records):
//   demo-qna             DMO-130 질문 기록 (답은 열 때마다 다시 계산, D-59와 같음)
//   demo-tagmeta-upload  DMO-140 이 브라우저에서 읽은 태그 목록 (어디로도 보내지 않음)
export const invDecisionStore = createLocalStore<Record<string, InvDecision>>('demo-investigations', {}, { shared: true });
export const tagMetaStore = createLocalStore<TagMetaRecord>('demo-tagmeta', EMPTY_RECORD, { shared: true });
export const qnaStore = createLocalStore<string[]>('demo-qna', []);
export const tagUploadStore = createLocalStore<Upload | null>('demo-tagmeta-upload', null);
