// Processing records of the demo plant analytics (D-82). People's decisions are shared records:
// in DB mode they are saved in PostgreSQL app_state (D-77), in file mode in the browser.
//   demo-recs      DMO-090 개선 제안: 채택 · 보류 · 기각 (사유, 사람, 시각)
//   demo-findings  DMO-050·060 분석 결과(원인 후보, 권장 조건) 판정
//   demo-tasks     DMO-100 개선 과제: 단계, 결정, 연습 문제 답, 완료 여부
import { createLocalStore } from '../localStore';
import { NOW, formatDateTime } from '../time';
import type { RecDecision } from './analytics';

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
