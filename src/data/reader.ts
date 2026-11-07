// Loads the data documents. File mode fetches public/mock JSON; DB mode (D-75) fetches the same
// documents from the data API, which rebuilds them from SQL Server and InfluxDB. Tests swap in a
// file reader.

export type JsonReader = (path: string) => Promise<unknown>;

/** 'db' when built or served with VITE_DATA_MODE=db (npm run dev, build:db), else 'file'. */
export const DATA_MODE: 'db' | 'file' = import.meta.env.VITE_DATA_MODE === 'db' ? 'db' : 'file';

const fetchReader: JsonReader = async (path) => {
  const url = DATA_MODE === 'db' ? `${import.meta.env.BASE_URL}api/data/${path}` : `${import.meta.env.BASE_URL}mock/${path}`;
  const res = await fetch(url).catch(() => null);
  if (!res) throw new Error(`데이터 서버에 연결하지 못했습니다(${path}). npm run api가 실행 중인지 확인하세요.`);
  if (!res.ok) {
    const detail = await res
      .json()
      .then((b: { error?: string }) => b.error)
      .catch(() => null);
    throw new Error(`${DATA_MODE === 'db' ? 'DB' : 'mock'}/${path}: ${res.status}${detail ? ` ${detail}` : ''}`);
  }
  return res.json();
};

let reader: JsonReader = fetchReader;
const cache = new Map<string, Promise<unknown>>();

export const setJsonReader = (next: JsonReader): void => {
  reader = next;
  cache.clear();
};

/** Read and cache one data document. Documents never change at runtime. */
export const readJson = <T>(path: string): Promise<T> => {
  let p = cache.get(path);
  if (!p) {
    p = reader(path);
    cache.set(path, p);
    p.catch(() => cache.delete(path));
  }
  return p as Promise<T>;
};
