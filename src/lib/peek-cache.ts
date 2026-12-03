export type PeekData = {
  description: string;
  comments: { id: string; body: string; author: string; createdAt: string }[];
  subTasks: number;
};

type Entry = { at: number; promise: Promise<PeekData> };

/** Peek data is read-mostly; this is short enough that an edit shows up on the next look. */
const TTL_MS = 20_000;
const cache = new Map<string, Entry>();

/**
 * The peek panel's description and comments, shared between the hover/J-K
 * prefetch and the panel itself, so a task opens with its content already here.
 */
export function loadPeek(id: string): Promise<PeekData> {
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.promise;
  const promise = fetch(`/api/issues/${id}/peek`).then(async (res) => {
    const body = (await res.json()) as { data?: PeekData; error?: string };
    if (!res.ok || !body.data) throw new Error(body.error ?? "Couldn't load this task.");
    return body.data;
  });
  const entry = { at: Date.now(), promise };
  cache.set(id, entry);
  // A failure shouldn't be served again.
  promise.catch(() => {
    if (cache.get(id) === entry) cache.delete(id);
  });
  if (cache.size > 100) cache.delete(cache.keys().next().value as string);
  return promise;
}

/** Warm the cache; errors are the panel's to show. */
export function prefetchPeek(id: string) {
  loadPeek(id).catch(() => {});
}
