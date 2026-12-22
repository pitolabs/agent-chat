"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAgentChat } from "../config.tsx";
import type { Labels } from "../labels.ts";
import type { DictationStore, PendingTake } from "../lib/dictation-store.ts";
import type { ChatBackend } from "../types.ts";

/** Longest dictation: the recording stops by itself and is transcribed. */
export const MAX_SECONDS = 300;
/** First supported wins: WebM/Opus (Chrome, Firefox, Android), MP4/AAC (Safari, iPhone), Ogg/Opus (older Firefox). */
const TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

/** Pauses before trying again by itself: they outlast a deploy of the server or of its transcriber, and a full queue. */
const RETRY_DELAYS = [2000, 5000, 15_000, 30_000];
/** One attempt, upload included. The server answers before this; it is for a connection that died without a word. */
const ATTEMPT_TIMEOUT_MS = 300_000;
/** A longer take that comes back empty is kept: more likely a fault than silence. */
const SILENCE_SECONDS = 10;

export type DictationState = "idle" | "starting" | "recording" | "transcribing";
/** What the transcript is for: the composer, to be read first, or a message sent at once (the ↑ while recording). */
export type DictationMode = "insert" | "send";

interface Take {
	id: string;
	/** Gives the take back to the store (see holdTake). */
	letGo: () => Promise<unknown>;
	stream: MediaStream;
	recorder: MediaRecorder;
	audio?: AudioContext;
	analyser?: AnalyserNode;
	wakeLock?: WakeLockSentinel;
	started: number;
	/**
	 * What to do with the recording once the recorder has flushed: transcribe it for a mode, leave it waiting in the
	 * store, or drop it. A recorder that stops by itself (an error, the microphone taken away) is transcribed.
	 */
	keep: DictationMode | "later" | false;
}

function microphoneError(error: unknown, labels: Labels): string {
	const name = error instanceof DOMException ? error.name : "";
	if (name === "NotAllowedError" || name === "SecurityError") return labels.microphoneDenied;
	if (name === "NotFoundError" || name === "OverconstrainedError") return labels.microphoneMissing;
	if (name === "NotReadableError" || name === "AbortError") return labels.microphoneInUse;
	return labels.microphoneFailed;
}

function transcribeError(code: string | undefined, labels: Labels): string {
	if (code === "timeout") return labels.transcribeTimeout;
	if (code === "empty") return labels.transcribeEmpty;
	if (code === "stopped") return labels.transcribeStopped;
	if (code === "busy") return labels.transcribeBusy;
	if (code === "too_large") return labels.transcribeTooLarge;
	if (code === "unreadable") return labels.transcribeUnreadable;
	return labels.transcribeUnavailable;
}

/** Resolves after `ms`, and not before the page is on screen (a phone cuts the network of a hidden one). */
function pause(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		const check = () => {
			if (!signal.aborted && document.visibilityState === "hidden") return;
			document.removeEventListener("visibilitychange", check);
			resolve();
		};
		const elapsed = () => {
			window.clearTimeout(timer);
			document.addEventListener("visibilitychange", check);
			check();
		};
		const timer = window.setTimeout(elapsed, ms);
		signal.addEventListener("abort", elapsed, { once: true });
	});
}

/**
 * The text of a recording, tried again while the failure is one that passes (no connection, transcriber busy or
 * restarting). Throws an Error whose message is the code for transcribeError.
 */
async function transcribeWithRetry(
	transcribe: NonNullable<ChatBackend["transcribe"]>,
	audio: Blob,
	signal: AbortSignal,
): Promise<string> {
	for (let attempt = 0; ; attempt++) {
		const timeout = AbortSignal.timeout(ATTEMPT_TIMEOUT_MS);
		let code = "unavailable";
		let passing = true;
		try {
			const result = await transcribe(audio, AbortSignal.any([signal, timeout]));
			if ("text" in result) return result.text;
			code = result.error;
			passing = code === "busy" || code === "unavailable";
		} catch {
			if (timeout.aborted) {
				code = "timeout";
				passing = false;
			}
		}
		if (signal.aborted) throw new Error("stopped");
		if (!passing || attempt >= RETRY_DELAYS.length) throw new Error(code);
		await pause(RETRY_DELAYS[attempt], signal);
		if (signal.aborted) throw new Error("stopped");
	}
}

/**
 * Dictation as in Claude's apps: record in the browser, send the take when the person taps ✓, and put the text in the
 * composer to be read and edited before sending (or send it at once). `onText` gets each transcript and its mode. `levels` is a ref the waveform reads
 * every frame (0..1, newest last), so recording does not re-render React 60 times a second.
 *
 * A take is in the store (dictation-store) from its first second until its text arrives; `pending` is the newest one
 * left waiting, by a failure here or by a page that closed, for the person to `retry` or `discard`.
 *
 * `transcribe` is one attempt (the retries are here) and `warm` wakes the transcriber as a take starts. Without
 * `enabled`, or without `transcribe`, the store is not opened, nothing listens and `start` does nothing.
 */
export function useDictation(
	onText: (text: string, mode: DictationMode) => void,
	{
		store,
		transcribe,
		warm,
		enabled,
	}: {
		store: DictationStore;
		transcribe: ChatBackend["transcribe"];
		warm: ChatBackend["warmTranscriber"];
		enabled: boolean;
	},
) {
	const { labels, notify } = useAgentChat();
	const available = enabled && transcribe !== undefined;
	const [state, setState] = useState<DictationState>("idle");
	const [seconds, setSeconds] = useState(0);
	const take = useRef<Take | null>(null);
	/** Between the tap and the microphone's answer (a permission prompt may wait for the person). */
	const starting = useRef(false);
	// Read when used, so a host that passes new functions on every render does not restart the take's callbacks.
	const host = useRef({ onText, transcribe, warm, labels, notify });
	host.current = { onText, transcribe, warm, labels, notify };
	const analyser = useRef<AnalyserNode | null>(null);

	const release = useCallback((current: Take) => {
		for (const track of current.stream.getTracks()) track.stop(); // the browser's "recording" indicator goes off
		void current.audio?.close().catch(() => {});
		void current.wakeLock?.release().catch(() => {});
		analyser.current = null;
	}, []);

	const [pending, setPending] = useState<(PendingTake & { reason?: string })[]>([]);
	const reasons = useRef(new Map<string, string>());
	const refresh = useCallback(async () => {
		const takes = await store.pendingTakes();
		setPending(takes.map((item) => ({ ...item, reason: reasons.current.get(item.id) })));
	}, [store]);
	const sending = useRef<AbortController | null>(null);

	/** Transcribes a take of the store. It leaves the store only once its text is in the person's hands. */
	const send = useCallback(
		async (id: string, mode: DictationMode, letGo: Take["letGo"]) => {
			const controller = new AbortController();
			sending.current = controller;
			setState("transcribing");
			let wakeLock: WakeLockSentinel | undefined;
			try {
				// A phone that locks meanwhile drops the connection.
				wakeLock = await navigator.wakeLock?.request("screen").catch(() => undefined);
				const recording = await store.readTake(id);
				const { transcribe } = host.current;
				if (!recording || !transcribe) return;
				const text = await transcribeWithRetry(transcribe, recording.audio, controller.signal);
				if (controller.signal.aborted) throw new Error("stopped");
				if (text) host.current.onText(text, mode);
				else {
					if (recording.seconds > SILENCE_SECONDS) throw new Error("empty");
					host.current.notify({ kind: "error", text: host.current.labels.nothingHeard });
				}
				void store.removeTake(id); // not awaited: a stuck IndexedDB must not hold the composer
			} catch (error) {
				const code = error instanceof Error ? error.message : undefined;
				reasons.current.set(id, transcribeError(code, host.current.labels));
			} finally {
				void wakeLock?.release().catch(() => {});
				if (sending.current === controller) {
					sending.current = null;
					setState("idle");
				}
				await letGo();
				window.dispatchEvent(new Event(store.TAKES_CHANGED));
			}
		},
		[store],
	);

	useEffect(() => {
		if (!available) return;
		void refresh();
		const changed = () => void refresh();
		window.addEventListener(store.TAKES_CHANGED, changed);
		return () => window.removeEventListener(store.TAKES_CHANGED, changed);
	}, [available, refresh, store]);

	/** Ends the take: `keep` says what becomes of it. While transcribing, `false` stops that and leaves it waiting. */
	const stop = useCallback((keep: Take["keep"]) => {
		const current = take.current;
		if (!current) {
			// (Only for X: a microphone that ends after its recorder did also comes here, with its take being transcribed.)
			if (!keep) sending.current?.abort();
			// Still waiting for the microphone (the permission prompt): X gives up on this take.
			if (starting.current && !keep) {
				starting.current = false;
				setState("idle");
			}
			return;
		}
		current.keep = keep;
		if (current.recorder.state === "inactive") return; // it stopped by itself: onstop is on its way
		if (keep) setState("transcribing");
		current.recorder.stop();
	}, []);

	const start = useCallback(async () => {
		if (!available || take.current || starting.current) return;
		if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
			host.current.notify({ kind: "error", text: host.current.labels.recordingUnsupported });
			return;
		}
		setState("starting");
		starting.current = true;
		// A transcriber may unload its model while idle: wake it while the person talks.
		host.current.warm?.();
		let stream: MediaStream;
		try {
			stream = await navigator.mediaDevices.getUserMedia({
				audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
			});
		} catch (error) {
			if (starting.current) {
				starting.current = false;
				setState("idle");
				host.current.notify({ kind: "error", text: microphoneError(error, host.current.labels) });
			}
			return;
		}
		if (!starting.current) {
			for (const track of stream.getTracks()) track.stop(); // cancelled (or left the page) while asking
			return;
		}
		starting.current = false;
		const mimeType = TYPES.find((type) => MediaRecorder.isTypeSupported(type));
		let recorder: MediaRecorder;
		try {
			recorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 64_000 } : undefined);
		} catch {
			for (const track of stream.getTracks()) track.stop();
			setState("idle");
			host.current.notify({ kind: "error", text: host.current.labels.recorderFailed });
			return;
		}
		const id = crypto.randomUUID();
		const current: Take = { id, letGo: store.holdTake(id), stream, recorder, started: Date.now(), keep: "insert" };
		// Label the recording with what the recorder makes, not with what was asked for.
		store.addTake(id, (recorder.mimeType || mimeType || "audio/webm").split(";")[0]);
		take.current = current;
		recorder.ondataavailable = (event) => {
			if (event.data.size > 0) store.addChunk(id, event.data); // iOS sometimes fires empty chunks
		};
		recorder.onstop = () => {
			release(current);
			if (take.current === current) take.current = null;
			if (current.keep === "insert" || current.keep === "send") {
				void send(id, current.keep, current.letGo);
				return;
			}
			if (!current.keep) void store.removeTake(id);
			setState("idle");
			void current.letGo().then(() => window.dispatchEvent(new Event(store.TAKES_CHANGED)));
		};
		// A phone call or another app taking the microphone ends the track: keep what was said until then.
		for (const track of stream.getAudioTracks()) track.onended = () => stop("insert");
		recorder.start(1000);
		setSeconds(0);
		setState("recording");
		try {
			const audio = new AudioContext();
			void audio.resume().catch(() => {});
			const node = audio.createAnalyser();
			node.fftSize = 1024;
			audio.createMediaStreamSource(stream).connect(node);
			current.audio = audio;
			current.analyser = node;
			analyser.current = node;
		} catch {} // the waveform is decoration: recording goes on without it
		try {
			current.wakeLock = await navigator.wakeLock?.request("screen"); // a locked phone cuts the microphone
		} catch {}
	}, [available, release, send, stop, store]);

	// The clock, the time limit, and a page that goes to the background (a phone stops the microphone there).
	useEffect(() => {
		if (state !== "recording") return;
		const timer = window.setInterval(() => {
			const current = take.current;
			if (!current) return;
			const elapsed = Math.floor((Date.now() - current.started) / 1000);
			setSeconds(elapsed);
			if (elapsed >= MAX_SECONDS) {
				host.current.notify({ kind: "info", text: host.current.labels.recordingLimit });
				stop("insert");
			}
		}, 250);
		const hidden = () => {
			if (document.visibilityState === "hidden") stop("insert");
		};
		document.addEventListener("visibilitychange", hidden);
		return () => {
			window.clearInterval(timer);
			document.removeEventListener("visibilitychange", hidden);
		};
	}, [state, stop]);

	// Leaving the conversation mid-take, or while it is transcribed, frees the microphone and leaves the take waiting:
	// the next composer offers it, and its text never goes to a conversation the person has left.
	useEffect(
		() => () => {
			starting.current = false;
			sending.current?.abort();
			const current = take.current;
			if (!current) return;
			current.keep = "later";
			if (current.recorder.state !== "inactive") current.recorder.stop();
			release(current);
		},
		[release],
	);

	const waiting = pending[0];
	return {
		state,
		seconds,
		analyser,
		start,
		pending: waiting,
		/** Always into the composer: by now the conversation may be another one, so nothing is sent unread. */
		retry: () => {
			if (waiting && state === "idle") void send(waiting.id, "insert", store.holdTake(waiting.id));
		},
		discard: () => {
			if (waiting) void store.removeTake(waiting.id).then(refresh);
		},
		cancel: () => stop(false),
		finish: (mode: DictationMode = "insert") => stop(mode),
	};
}
