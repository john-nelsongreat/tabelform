/* global window */
import IronsheetWorker from './worker?worker';

type WorkerResult = {
  id: number;
  name: string;
  valid: boolean;
  error?: string;
  archive?: unknown;
  validation?: unknown;
  diff?: unknown;
  output?: ArrayBuffer;
};

type Pending = { resolve: (result: WorkerResult) => void; reject: (error: Error) => void };

const worker = new IronsheetWorker();
const pending = new Map<number, Pending>();
let nextId = 1;

worker.addEventListener('message', (event: MessageEvent<WorkerResult>) => {
  const result = event.data;
  const request = pending.get(result.id);
  if (!request) return;
  pending.delete(result.id);
  request.resolve(result);
});

worker.addEventListener('error', (event: ErrorEvent) => {
  for (const request of pending.values()) request.reject(new Error(event.message));
  pending.clear();
});

(window as Window & {
  runIronsheet: (name: string, bytes: Uint8Array) => Promise<WorkerResult>;
}).runIronsheet = (name, bytes) => new Promise((resolve, reject) => {
  const id = nextId++;
  pending.set(id, { resolve, reject });
  worker.postMessage({ id, name, bytes: bytes.buffer }, [bytes.buffer]);
});
