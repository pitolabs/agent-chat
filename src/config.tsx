"use client";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { defaultAttachments } from "./attachments.ts";
import { defaultLabels, type Labels } from "./labels.ts";
import type { AgentChatConfig } from "./types.ts";

const warn: NonNullable<AgentChatConfig["notify"]> = ({ text }) => console.warn(text);
function resolve(config: AgentChatConfig) {
	return {
		...config,
		labels: { ...defaultLabels(config.agent.name), ...config.labels },
		storageKey: config.storageKey ?? "agent-chat",
		features: config.features ?? {},
		attachments: config.attachments ?? defaultAttachments,
		notify: config.notify ?? warn,
	};
}
type ResolvedConfig = AgentChatConfig &
	Required<Pick<AgentChatConfig, "notify" | "features" | "attachments" | "storageKey">> & { labels: Labels };
const Context = createContext<ResolvedConfig | null>(null);
export function AgentChatProvider({ config, children }: { config: AgentChatConfig; children: ReactNode }) {
	const value = useMemo(() => resolve(config), [config]);
	return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useAgentChat() {
	const value = useContext(Context);
	if (!value) throw new Error("Wrap the conversation in AgentChatProvider");
	return value;
}
