import type { ChatTransport, FileUIPart, TextUIPart, UIMessage } from "ai";
import type { AnchorHTMLAttributes, ComponentType, ReactNode } from "react";
import type { Components } from "react-markdown";
import type { Labels } from "./labels.ts";

export interface ThreadSummary {
	id: string;
	title: string;
	updatedAt: string;
}

/** Who is using the agent right now: `thread` is set only when it is the caller's own conversation. */
export interface RunningInfo {
	by: string;
	thread: string | null;
}

export interface ThreadList {
	threads: ThreadSummary[];
	running: RunningInfo | null;
}
export interface History {
	messages: UIMessage[];
	running: boolean;
	run: string | null;
}
export type ChatFailure =
	| { kind: "busy"; by?: string }
	| { kind: "too_large" }
	| { kind: "unavailable" }
	| { kind: "failed"; detail?: string; network?: boolean };
export interface ChatBackend {
	/** Call admitted when the server takes the turn, with the run ID if available. */
	transport(admitted: (run: string | null) => void): ChatTransport<UIMessage>;
	failure(error: Error): ChatFailure;
	/** With stop: a turn survives the tab and can be stopped on the server. */
	history?(thread: string, signal: AbortSignal): Promise<History>;
	/** False if that run is no longer the one running. */
	stop?(thread: string, run: string): Promise<boolean>;
	threads?(): Promise<ThreadList>;
	remove?(thread: string): Promise<"deleted" | "busy">;
	/** One attempt. Reject on network failure; codes: busy, unavailable, timeout, too_large, unreadable. */
	transcribe?(audio: Blob, signal: AbortSignal): Promise<{ text: string } | { error: string }>;
	warmTranscriber?(): void;
}
export interface ToolCall {
	id: string;
	name: string;
	state: string;
	input: unknown;
	output: unknown;
	errorText?: string;
}
export type ToolStatus = "running" | "done" | "error";
type Icon = ComponentType<{ className?: string }>;
export interface Suggestion {
	id: string;
	title: string;
	detail?: string;
	icon?: Icon;
	action: { send: string } | { fill: string } | { attach: true };
}
export interface AttachmentPolicy {
	accept: string;
	camera?: string;
	maxFiles: number;
	maxFileBytes: number;
	maxTotalBytes: number;
	accepts(file: File): boolean;
	toPart?(file: File): Promise<FileUIPart | TextUIPart>;
	/** Recognise a text attachment so the bubble can show its name instead of its contents. */
	textAttachmentName?(text: string): string | undefined;
}
export interface AgentChatConfig {
	agent: { name: string; Mark: Icon };
	backend: ChatBackend;
	labels?: Partial<Labels>;
	storageKey?: string;
	notify?: (notice: { kind: "error" | "info"; text: string }) => void;
	suggestions?: Suggestion[];
	attachments?: AttachmentPolicy | false;
	describeTool?: (call: ToolCall, status: ToolStatus) => { title: string; link?: { href: string; label: string } };
	markdownComponents?: Components;
	messageExtras?: (message: UIMessage) => { actions?: ReactNode; below?: ReactNode } | undefined;
	onOpenAttachment?: (file: { name: string; mediaType: string; url: string }) => void;
	features?: { dictation?: boolean; queue?: boolean; quote?: boolean; retry?: boolean; timestamps?: boolean };
	limit?: { max: number; onContinue?: (thread: string) => Promise<void> };
}
export interface ChatProps {
	thread: string;
	initial?: UIMessage[];
	fresh?: boolean;
	running?: boolean;
	initialRun?: string | null;
	/** Sent once after the conversation mounts. */
	firstMessage?: string;
	/** The server accepted the first turn of a fresh conversation. */
	onStarted?: () => void;
	onTurnStart?: () => void;
	onTurnEnd?: () => void;
	onMessagesChange?: (messages: UIMessage[]) => void;
	notice?: string;
	classNames?: { root?: string; content?: string; tray?: string };
}
export interface ChatShellProps {
	user?: { name: string; image?: string | null };
	activeThread?: string | null;
	hrefOf(thread: string): string;
	newChatHref: string;
	Link?: ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }>;
	onNewChat?: () => void;
	onDeleted?: (thread: string) => void;
	timeZone?: string;
	onToggleTheme?: () => void;
	onSignOut?: () => Promise<void>;
	children: ReactNode;
}
export interface HttpBackendOptions {
	base: string;
	fetch?: (path: string, init?: RequestInit) => Promise<Response>;
	runHeader?: string;
	titleOf?: (text: string) => string;
}
