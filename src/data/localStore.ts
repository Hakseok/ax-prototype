// Overlay stores for edits made on screens (D-04). The base data stays unchanged; every screen
// reads base data merged with these overlays.
//   - File mode, and per-viewer conveniences (signed-in user, assistant history): browser storage.
//   - DB mode, shared stores (D-77): PostgreSQL through the data API (/api/state), so every
//     viewer sees the same processing records. Writes are optimistic: the screen updates at once,
//     then the save goes out in order; a version conflict re-runs the updater on the newer value.
import { useSyncExternalStore } from 'react';
import { DATA_MODE } from './reader';

const PREFIX = 'ax-prototype.';

export interface LocalStore<T> {
  get(): T;
  set(next: T | ((prev: T) => T)): void;
  subscribe(listener: () => void): () => void;
  reset(): void;
}

export interface StoreOptions {
  /** Processing records every viewer should share: kept in the database in DB mode. */
  shared?: boolean;
}

// ---- server state (DB mode) ----------------------------------------------------------------------

interface Remote {
  value: unknown;
  version: number;
}
const remote = new Map<string, Remote>();
/** Shared stores created so far, so a reload of the server state reaches them. */
const hydrators = new Map<string, (r: Remote | undefined) => void>();
const errorListeners = new Set<(message: string) => void>();

const stateUrl = (key?: string) => `${import.meta.env.BASE_URL}api/state${key ? `/${encodeURIComponent(key)}` : ''}`;

/** Load every shared store from the database (DB mode only; a no-op in file mode). */
export async function loadSharedState(): Promise<void> {
  if (DATA_MODE !== 'db') return;
  const res = await fetch(stateUrl()).catch(() => null);
  if (!res?.ok) throw new Error(`처리 기록을 데이터베이스에서 읽지 못했습니다${res ? ` (${res.status})` : ''}`);
  const rows = (await res.json()) as ({ key: string } & Remote)[];
  remote.clear();
  for (const r of rows) remote.set(r.key, { value: r.value, version: r.version });
  for (const [key, hydrate] of hydrators) hydrate(remote.get(key));
}

/** Called with a message when a save to the database fails. */
export const onSharedSaveError = (listener: (message: string) => void) => {
  errorListeners.add(listener);
  return () => {
    errorListeners.delete(listener);
  };
};
const reportError = (message: string) => errorListeners.forEach((l) => l(message));

/** Current signed-in user id, recorded with each saved change (set by the shell). */
let actor: string | null = null;
export const setStateActor = (userId: string | null) => {
  actor = userId;
};

// ---- stores ------------------------------------------------------------------------------------

export const createLocalStore = <T>(key: string, initial: T, options: StoreOptions = {}): LocalStore<T> =>
  options.shared && DATA_MODE === 'db' ? createRemoteStore(key, initial) : createBrowserStore(key, initial);

function createBrowserStore<T>(key: string, initial: T): LocalStore<T> {
  const storageKey = PREFIX + key;
  const listeners = new Set<() => void>();
  let value: T = initial;
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(storageKey);
    if (raw) value = JSON.parse(raw) as T;
  } catch {
    value = initial;
  }
  const emit = () => listeners.forEach((l) => l());
  return {
    get: () => value,
    set(next) {
      value = typeof next === 'function' ? (next as (prev: T) => T)(value) : next;
      try {
        localStorage.setItem(storageKey, JSON.stringify(value));
      } catch {
        // Storage unavailable: the change lasts until the page reloads.
      }
      emit();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reset() {
      value = initial;
      try {
        localStorage.removeItem(storageKey);
      } catch {
        // ignore
      }
      emit();
    }
  };
}

const MAX_RETRIES = 3;

function createRemoteStore<T>(key: string, initial: T): LocalStore<T> {
  const listeners = new Set<() => void>();
  const r = remote.get(key);
  let value = (r?.value as T | undefined) ?? initial;
  let version = r?.version ?? 0;
  let pending = 0;
  let queue: Promise<void> = Promise.resolve();
  const emit = () => listeners.forEach((l) => l());

  hydrators.set(key, (next) => {
    // Never overwrite local changes still on their way to the server.
    if (pending || (next?.version ?? 0) === version) return;
    value = (next?.value as T | undefined) ?? initial;
    version = next?.version ?? 0;
    emit();
  });

  const save = (update: (prev: T) => T, local: T) => {
    pending++;
    queue = queue
      .then(async () => {
        let body = local;
        for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
          const res = await fetch(stateUrl(key), {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ value: body, version, userId: actor })
          });
          if (!res.ok) throw new Error(`${res.status}`);
          const answer = (await res.json()) as { ok: boolean } & Remote;
          if (answer.ok) {
            version = answer.version;
            return;
          }
          // Someone else saved first: apply this change again on top of theirs.
          const latest = answer;
          version = latest.version;
          body = update((latest.value as T | undefined) ?? initial);
          value = body;
          emit();
        }
        throw new Error('다른 사용자의 저장과 계속 겹칩니다');
      })
      .catch((e: unknown) => reportError(`처리 기록을 데이터베이스에 저장하지 못했습니다(${key}): ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => {
        pending--;
      });
  };

  return {
    get: () => value,
    set(next) {
      const update = typeof next === 'function' ? (next as (prev: T) => T) : () => next;
      value = update(value);
      emit();
      save(update, value);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reset() {
      value = initial;
      emit();
      pending++;
      queue = queue
        .then(async () => {
          const res = await fetch(stateUrl(key), { method: 'DELETE', headers: { 'X-User-Id': actor ?? '' } });
          if (!res.ok) throw new Error(`${res.status}`);
          version = 0;
        })
        .catch((e: unknown) => reportError(`처리 기록을 초기화하지 못했습니다(${key}): ${e instanceof Error ? e.message : String(e)}`))
        .finally(() => {
          pending--;
        });
    }
  };
}

export const useLocalStore = <T>(store: LocalStore<T>): T => useSyncExternalStore(store.subscribe, store.get, store.get);
