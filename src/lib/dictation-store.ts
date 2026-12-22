/**
 * The recordings not transcribed yet. Each second of a take is kept here as it is recorded, in memory and in this
 * browser's IndexedDB, and leaves only when its text has arrived or the person discards it: a reload, a lost
 * connection, an expired session or a phone closing the page does not lose a long dictation. Where IndexedDB is
 * missing or full, the copy in memory still serves until the page closes.
 */
export interface PendingTake {
	id: string;
	/** About how long it is: the recorder hands over one chunk a second. */
	seconds: number;
}

interface TakeInfo {
	id: string;
	type: string;
	started: number;
}

export interface DictationStore {
	TAKES_CHANGED: string;
	holdTake(id: string): () => Promise<unknown>;
	addTake(id: string, type: string): void;
	addChunk(id: string, chunk: Blob): void;
	readTake(id: string): Promise<{ audio: Blob; seconds: number } | undefined>;
	removeTake(id: string): Promise<unknown>;
	clearTakes(): Promise<unknown>;
	pendingTakes(): Promise<PendingTake[]>;
}
const stores = new Map<string, DictationStore>();
export function dictationStore(storageKey: string) {
	let store = stores.get(storageKey);
	if (!store) {
		store = createStore(storageKey);
		stores.set(storageKey, store);
	}
	return store;
}
export function clearDictation(storageKey: string) {
	return dictationStore(storageKey).clearTakes();
}
function createStore(storageKey: string) {
	/** Fired on `window` when a take is left waiting, for the composer on screen to offer it. */
	const TAKES_CHANGED = `${storageKey}:dictation-takes`;

	const memory = new Map<string, { info: TakeInfo; chunks: Blob[] }>();
	/** Takes this page is recording or transcribing. A Web Lock says the same to the other tabs, and ends with the page. */
	const inUse = new Set<string>();
	const lockName = (id: string) => `${storageKey}-dictation:${id}`;
	const chunksOf = (id: string) => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);

	let database: Promise<IDBDatabase> | undefined;
	function open(): Promise<IDBDatabase> {
		database ??= new Promise<IDBDatabase>((resolve, reject) => {
			const request = indexedDB.open(`${storageKey}-dictation`, 1);
			request.onupgradeneeded = () => {
				request.result.createObjectStore("takes", { keyPath: "id" });
				request.result.createObjectStore("chunks"); // key: [take id, position]
			};
			request.onsuccess = () => {
				// iOS may close the connection of a page it suspended: the next use opens another.
				request.result.onclose = () => {
					database = undefined;
				};
				resolve(request.result);
			};
			request.onerror = () => reject(request.error);
		}).catch((error) => {
			database = undefined;
			throw error;
		});
		return database;
	}

	async function transact<T>(mode: IDBTransactionMode, work: (tx: IDBTransaction) => IDBRequest<T>): Promise<T> {
		const db = await open();
		return new Promise((resolve, reject) => {
			const tx = db.transaction(["takes", "chunks"], mode);
			const request = work(tx);
			tx.oncomplete = () => resolve(request.result);
			tx.onabort = () => reject(tx.error);
		});
	}

	/** Writes run one after another, so a chunk never lands after its take was removed. A failed one leaves memory only. */
	let writes: Promise<unknown> = Promise.resolve();
	function write(work: () => Promise<unknown>): Promise<unknown> {
		writes = writes.then(work).catch(() => {});
		return writes;
	}

	/** Marks a take as being recorded or transcribed here. The function returned gives it back, once its promise resolves. */
	function holdTake(id: string): () => Promise<unknown> {
		const { promise, resolve } = Promise.withResolvers<void>();
		inUse.add(id);
		const lock = navigator.locks?.request(lockName(id), () => promise).catch(() => {});
		return () => {
			inUse.delete(id);
			resolve();
			return Promise.resolve(lock);
		};
	}

	function addTake(id: string, type: string): void {
		const info = { id, type, started: Date.now() };
		memory.set(id, { info, chunks: [] });
		void write(() => transact("readwrite", (tx) => tx.objectStore("takes").put(info)));
	}

	function addChunk(id: string, chunk: Blob): void {
		const position = memory.get(id)?.chunks.push(chunk);
		if (position === undefined) return;
		void write(async () => {
			const bytes = await chunk.arrayBuffer(); // Safari has lost Blobs kept in IndexedDB
			await transact("readwrite", (tx) => tx.objectStore("chunks").put(bytes, [id, position]));
		});
	}

	/** The whole recording and about how long it is, or undefined when it is gone (transcribed or discarded in another tab). */
	async function readTake(id: string): Promise<{ audio: Blob; seconds: number } | undefined> {
		const here = memory.get(id);
		if (here) return whole(here.info, here.chunks);
		const info: TakeInfo | undefined = await transact("readonly", (tx) => tx.objectStore("takes").get(id));
		const chunks: ArrayBuffer[] = await transact("readonly", (tx) => tx.objectStore("chunks").getAll(chunksOf(id)));
		return info && whole(info, chunks);
	}

	function whole({ type }: TakeInfo, chunks: BlobPart[]) {
		return chunks.length ? { audio: new Blob(chunks, { type }), seconds: chunks.length } : undefined;
	}

	function removeTake(id: string): Promise<unknown> {
		memory.delete(id);
		return write(() =>
			transact("readwrite", (tx) => {
				tx.objectStore("takes").delete(id);
				return tx.objectStore("chunks").delete(chunksOf(id));
			}),
		);
	}

	/** Signing out: the next person on this browser must not find these recordings. */
	function clearTakes(): Promise<unknown> {
		memory.clear();
		return write(() =>
			transact("readwrite", (tx) => {
				tx.objectStore("takes").clear();
				return tx.objectStore("chunks").clear();
			}),
		);
	}

	/** The takes waiting for the person, newest first: none being recorded or transcribed, here or in another tab. */
	async function pendingTakes(): Promise<PendingTake[]> {
		const found = new Map<string, PendingTake & { started: number }>();
		try {
			await writes;
			const infos: TakeInfo[] = await transact("readonly", (tx) => tx.objectStore("takes").getAll());
			for (const { id, started } of infos) {
				const seconds = await transact("readonly", (tx) => tx.objectStore("chunks").count(chunksOf(id)));
				found.set(id, { id, started, seconds });
			}
		} catch {}
		for (const [id, { info, chunks }] of memory) found.set(id, { id, started: info.started, seconds: chunks.length });
		const locks = await navigator.locks?.query().catch(() => undefined);
		const held = new Set(locks?.held?.map((lock) => lock.name));
		return [...found.values()]
			.filter((take) => take.seconds > 0 && !inUse.has(take.id) && !held.has(lockName(take.id)))
			.sort((a, b) => b.started - a.started)
			.map(({ id, seconds }) => ({ id, seconds }));
	}
	return { TAKES_CHANGED, holdTake, addTake, addChunk, readTake, removeTake, clearTakes, pendingTakes };
}
