import { CalendarRange, FileSearch, MessagesSquare, ReceiptText, ShoppingBasket } from "lucide-react";
import { type AnchorHTMLAttributes, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
	type AgentChatConfig,
	AgentChatProvider,
	Chat,
	ChatShell,
	ChatSkeleton,
	ChatUnavailable,
	defaultAttachments,
	type History,
	httpBackend,
} from "../dist/index.js";

const variant = location.pathname.split("/")[1] === "prefixed" ? "prefixed" : "plain";
const link = document.createElement("link");
link.rel = "stylesheet";
link.href = `/${variant}.css`;
document.head.append(link);
const agent = { name: "Assistente", Mark: MessagesSquare };
// Following a running turn is on unless /plain/?poll: a server without the stream route is read by its history.
const resume = !new URLSearchParams(location.search).has("poll");
const full = httpBackend({ base: "/api/full", questions: true, resume });
// The queue is off unless asked for (/plain/?queue): it changes what the composer does while an answer streams.
const queue = new URLSearchParams(location.search).has("queue");
const { transport, failure } = httpBackend({ base: "/api/minimal" });
const user = { name: "Dev" };
const newThread = () => `app-${crypto.randomUUID()}`;
const hrefOf = (thread: string) => `/plain/c/${thread}`;
const toolNames: Record<string, string> = {
	web_open: "Abrindo o site",
	web_read: "Lendo a página",
	received_files: "Vendo os arquivos recebidos",
	archive_file: "Arquivando o documento",
	knowledge_page: "Gravando na base",
	knowledge_read: "Lendo a base",
	knowledge_search: "Procurando na base",
	mastra_workspace_list_files: "Consultando os documentos",
	document_link: "Gerando o link",
};
const plain: AgentChatConfig = {
	agent,
	backend: full,
	features: { dictation: true, questions: true, queue },
	labels: { disclaimer: "Confira as informações importantes antes de usar." },
	suggestions: [
		{
			id: "receipt",
			title: "Registrar uma nota fiscal",
			detail: "Envie uma foto ou PDF",
			icon: ReceiptText,
			action: { attach: true },
		},
		{
			id: "quote",
			title: "Cotar uma estadia",
			detail: "Consulte preço e disponibilidade",
			icon: CalendarRange,
			action: { fill: "Quanto fica de DD/MM a DD/MM para 2 adultos, sem pet?" },
		},
		{
			id: "purchases",
			title: "O que compramos este mês?",
			detail: "Confira as compras",
			icon: ShoppingBasket,
			action: { send: "O que compramos este mês?" },
		},
		{
			id: "document",
			title: "Encontrar um documento",
			detail: "Busque nos arquivos",
			icon: FileSearch,
			action: { fill: "Procure o documento: " },
		},
	],
	describeTool({ name, output }) {
		const data = output as { archived?: string; link?: string } | undefined;
		return {
			title: [toolNames[name] ?? name, data?.archived].filter(Boolean).join(" · "),
			link: data?.link ? { href: data.link, label: "Baixar (7 dias)" } : undefined,
		};
	},
};
function navigate(href: string) {
	history.pushState(null, "", href);
	window.dispatchEvent(new PopStateEvent("popstate"));
}
function Link({ href, onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
	return (
		<a
			{...props}
			href={href}
			onClick={(event) => {
				onClick?.(event);
				if (event.defaultPrevented || event.ctrlKey || event.metaKey) return;
				event.preventDefault();
				navigate(href);
			}}
		/>
	);
}
function route() {
	const existing = location.pathname.split("/c/")[1];
	return { thread: existing ?? newThread(), fresh: !existing };
}
function Conversation({ thread, fresh }: { thread: string; fresh: boolean }) {
	const [loaded, setLoaded] = useState<History | null>();
	useEffect(() => {
		if (fresh || loaded !== undefined) return;
		const controller = new AbortController();
		full.history(thread, controller.signal).then(
			(result) => setLoaded(result),
			() => {
				if (!controller.signal.aborted) setLoaded(null);
			},
		);
		return () => controller.abort();
	}, [thread, fresh, loaded]);
	if (loaded === null)
		return (
			<ChatUnavailable
				onRetry={() => {
					setLoaded(undefined);
				}}
			/>
		);
	if (!fresh && !loaded) return <ChatSkeleton />;
	return (
		<Chat
			thread={thread}
			fresh={fresh}
			initial={loaded?.messages}
			running={loaded?.running}
			initialRun={loaded?.run}
			onStarted={() => history.replaceState(null, "", hrefOf(thread))}
		/>
	);
}
function Plain() {
	const [view, setView] = useState(route);
	const [notice, setNotice] = useState("");
	useEffect(() => {
		const update = () => setView(route());
		window.addEventListener("popstate", update);
		return () => window.removeEventListener("popstate", update);
	}, []);
	if (location.pathname === "/plain/sign-in")
		return (
			<main>
				<button
					type="button"
					className="rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/95"
					onClick={() => navigate("/plain/")}
				>
					Entrar no exemplo
				</button>
			</main>
		);
	return (
		<AgentChatProvider config={{ ...plain, notify: ({ text }) => setNotice(text) }}>
			<ChatShell
				user={user}
				Link={Link}
				activeThread={view.thread}
				hrefOf={hrefOf}
				newChatHref="/plain/"
				onDeleted={(id) => {
					if (id === view.thread) navigate("/plain/");
				}}
				onToggleTheme={() => document.documentElement.classList.toggle("dark")}
				onSignOut={async () => navigate("/plain/sign-in")}
			>
				<Conversation key={view.thread} {...view} />
				{notice && <p role="alert">{notice}</p>}
			</ChatShell>
		</AgentChatProvider>
	);
}
function Embedded() {
	const [thread] = useState(newThread);
	const [notice, setNotice] = useState("");
	const config: AgentChatConfig = {
		agent,
		backend: { transport, failure },
		suggestions: [{ id: "summary", title: "Resumo do mês", action: { send: "Resuma este mês" } }],
		features: { queue: true, quote: true, retry: true, timestamps: true },
		limit: { max: 6, onContinue: async () => setNotice("Conversa continuada") },
		messageExtras: () => ({ below: <span>Avaliar resposta</span> }),
		markdownComponents: {
			a: ({ href, children }) => (
				<a href={href} target="_blank" rel="noopener noreferrer">
					{children}
				</a>
			),
		},
		attachments: {
			...defaultAttachments,
			accept: "text/plain",
			camera: undefined,
			accepts: (file) => file.type === "text/plain",
			toPart: async (file) => ({ type: "text", text: `Anexo: ${file.name}\n${await file.text()}` }),
			textAttachmentName: (text) => /^Anexo: (.+)\n/.exec(text)?.[1],
		},
		notify: ({ text }) => setNotice(text),
	};
	return (
		<main className="flex h-[calc(100dvh-1rem)] flex-col">
			<h1>Portal</h1>
			<AgentChatProvider config={config}>
				<Chat thread={thread} notice={notice} />
			</AgentChatProvider>
		</main>
	);
}
if (variant === "plain" && matchMedia("(prefers-color-scheme: dark)").matches)
	document.documentElement.classList.add("dark");
const node = document.getElementById("root");
if (node) createRoot(node).render(variant === "plain" ? <Plain /> : <Embedded />);
