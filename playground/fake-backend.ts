// The last message selects the scripted answer.
//   "ocupado" -> 409 busy; "erro" -> a stream error; "nota" -> received_files, archive_file, knowledge_page, a confirmation;
//   "quanto" -> web_open, then a long answer with tables; "documento" -> knowledge_search, a workspace tool, document_link;
//   "vence" -> a 4-column table (Documento, Vencimento, Valor, Situação) with a footnote;
//   "compra" -> a purchases table with the 11 columns of the manual's financeiro/compras pages;
//   "travado" -> a 200 stream that only says "start" and then nothing until stopped;
//   "trabalhando" -> a tool call that starts (web_open) and never finishes until stopped;
//   "aba fechada" -> web_open for 3 s, then an answer: a turn that ends by itself, read or not;
//   "rascunho longo" -> two ```message blocks, a long one and a short one, and a common code block;
//   "queda" -> an answer whose connection breaks after a few words; "fim calado" -> one whose stream closes there, with no
//   "finish"; "parada" -> one whose stream stays open there and says nothing more. In all three the run goes on and is stored
//   ("devagar": the first words take 2 s);
//   anything else -> two sentences.
// Questions, only on the full backend and for a POST with "X-Agent-Questions: 1" (without it: "anything else"):
//   "entrevista" -> a single choice, then a multiple choice, then "Anotado: <answer> · <answer>." ("sem resposta" for a
//   skipped one); with "devagar" the first question takes 3 s; "pergunta aberta" -> one question without options;
//   "formulário" -> three questions in one form, then "Anotado: …" the same way.
// Contract of the run id: /chat answers with the header x-agent-chat-run (a uuid naming that turn), the history and the
// thread list carry it for the person's own running turn, and POST /threads/:id/stop needs {"run": "<uuid>"} (400
// without) and answers {"stopped":true} only while that run is the one running in that thread.
// The history of a thread whose title holds "carregando" is answered after 2.5 s (for tests of the loading state).
import {
	createUIMessageStream,
	createUIMessageStreamResponse,
	readUIMessageStream,
	type UIMessage,
	type UIMessageChunk,
} from "ai";

const THREAD_ID = /^app-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_BODY = 32 * 1024 * 1024;

interface Question {
	question: string;
	options?: { label: string; description?: string; recommended?: boolean }[];
	selectionMode?: "single_select" | "multi_select";
}

const INTERVIEW: Question[] = [
	{
		question: "Qual é o objetivo principal?",
		selectionMode: "single_select",
		options: [
			{ label: "Reduzir custos", description: "Cortar despesas recorrentes sem piorar o serviço" },
			{ label: "Aumentar receita", description: "Vender mais para quem já compra", recommended: true },
		],
	},
	{
		question: "Quais áreas entram no plano?",
		selectionMode: "multi_select",
		options: [{ label: "Compras", recommended: true }, { label: "Vendas" }, { label: "Estoque" }],
	},
];
const LONG_DRAFT = [
	"Olá! Seguem as informações da **reserva**:",
	"",
	`https://example.com/${"caminho-longo".repeat(12)}`,
	"",
	...Array.from({ length: 16 }, (_, index) => `${index + 1}. Orientação de chegada.`),
	"",
	"Até breve!",
].join("\n");
const SHORT_DRAFT = "Olá! O check-in é a partir das 15h.\n\nQualquer dúvida, é só chamar.";
const OPEN_QUESTION: Question[] = [{ question: "O que mais devemos considerar?" }];

const FORM: Question[] = [
	{
		question: "Quanto tempo de uso tinha a cadeira?",
		options: [{ label: "Menos de 1 ano" }, { label: "1 ano" }, { label: "2 anos ou mais" }],
	},
	{
		question: "Quais comprovantes você tem?",
		selectionMode: "multi_select",
		options: [{ label: "Recibo" }, { label: "Nota fiscal" }, { label: "Fotos" }],
	},
	{ question: "Qual valor devemos pedir?" },
];

/** A run suspended on a question: the assistant message it is writing and what was answered so far. */
interface Pending {
	runId: string;
	toolCallId: string;
	message: UIMessage;
	questions: Question[];
	/** All the questions in one call, answered together. */
	form: boolean;
	answers: string[];
}

interface Thread {
	pending?: Pending;
	id: string;
	archived?: boolean;
	title: string;
	updatedAt: Date;
	messages: UIMessage[];
}

class Aborted extends Error {}

const sleep = (ms: number, signal: AbortSignal) => {
	const { promise, resolve } = Promise.withResolvers<void>();
	const timer = setTimeout(resolve, ms);
	signal.addEventListener(
		"abort",
		() => {
			clearTimeout(timer);
			resolve();
		},
		{ once: true },
	);
	return promise;
};

const json = (body: unknown, status = 200) => Response.json(body, { status });
const fail = (error: string, status: number, extra?: Record<string, string>) => json({ error, ...extra }, status);

function textOf(message: UIMessage): string {
	return message.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(" ");
}

function fileSize(url: string): number {
	const comma = url.indexOf(",");
	return comma < 0 ? 0 : Buffer.from(url.slice(comma + 1), "base64").byteLength;
}

/** What the model reads for an answer the question allows; undefined for any other. */
function answerOf({ options, selectionMode }: Question, answer: unknown): string | string[] | undefined {
	if (!answer || typeof answer !== "object") return;
	const { selected = [], text, ...rest } = answer as { selected?: unknown; text?: unknown };
	if (Object.keys(rest).length || !Array.isArray(selected) || new Set(selected).size !== selected.length) return;
	if (!selected.every((label) => options?.some((option) => option.label === label))) return;
	if (text !== undefined && (typeof text !== "string" || !text.trim())) return;
	const values: string[] = text === undefined ? selected : [...selected, text.trim()];
	if (selectionMode === "multi_select") return values.length ? values : undefined;
	return values.length === 1 ? values[0] : undefined;
}

/** One value per question of a form, null for one left blank; undefined unless at least one is answered. */
function formAnswers(questions: Question[], answers: unknown) {
	if (!Array.isArray(answers) || answers.length !== questions.length || answers.every((a) => a === null)) return;
	return questions.map((question, i) => (answers[i] === null ? null : answerOf(question, answers[i])));
}

/** What the browser gets of a run that goes on without it: a few words, then the connection breaks, closes or hangs. */
function cut(stream: ReadableStream<UIMessageChunk>, how: "break" | "close" | "hang") {
	const reader = stream.getReader();
	let words = 0;
	return new ReadableStream<UIMessageChunk>({
		async pull(controller) {
			if (words === 4) {
				if (how === "hang") return new Promise(() => {});
				if (how === "close") controller.close();
				else controller.error(new Error("scripted drop"));
				return;
			}
			const { done, value } = await reader.read();
			if (done) return controller.close();
			if (value.type === "text-delta") words++;
			controller.enqueue(value);
		},
	});
}

export function fakeBackend(minimal = false): (req: Request) => Promise<Response> {
	const delay = 150;
	const threads = new Map<string, Thread>();
	let current:
		| { thread: string; run: string; controller: AbortController; live: ReadableStream<UIMessageChunk> }
		| undefined;
	let counter = 0;

	function script(text: string, last: UIMessage, signal: AbortSignal, release: () => void) {
		const pause = async (ms = delay) => {
			await sleep(ms, signal);
			if (signal.aborted) throw new Aborted();
		};
		return createUIMessageStream({
			onError: () => "Assistente não conseguiu terminar a resposta",
			execute: async ({ writer }) => {
				const say = async (words: string) => {
					const id = `t${++counter}`;
					writer.write({ type: "text-start", id });
					for (const word of words.split(/(?<=\s)/)) {
						writer.write({ type: "text-delta", id, delta: word });
						await pause(Math.min(delay, 40));
					}
					writer.write({ type: "text-end", id });
				};
				const tool = async (toolName: string, input: unknown, output: unknown, dynamic = false) => {
					const toolCallId = `call_${++counter}`;
					writer.write({ type: "tool-input-start", toolCallId, toolName, ...(dynamic ? { dynamic } : {}) });
					writer.write({ type: "tool-input-available", toolCallId, toolName, input, ...(dynamic ? { dynamic } : {}) });
					await pause(delay * 3);
					writer.write({ type: "tool-output-available", toolCallId, output, ...(dynamic ? { dynamic } : {}) });
				};
				try {
					writer.write({ type: "start" });
					await pause();
					const lower = text.toLowerCase();
					if (minimal && lower.includes("link")) await say("[site](https://example.com)");
					else if (lower.includes("aba fechada")) {
						await tool(
							"web_open",
							{ url: "https://example.com/rooms/example-listing-with-a-long-identifier" },
							{ ok: true },
						);
						await pause(3000);
						await say("Pronto: a Unidade A está livre nessas datas.");
					} else if (lower.includes("rascunho longo")) {
						await say(
							`Duas opções:\n\n\`\`\`message\n${LONG_DRAFT}\n\`\`\`\n\n\`\`\`message\n${SHORT_DRAFT}\n\`\`\`\n\n\`\`\`\ncódigo comum\n\`\`\``,
						);
					} else if (/queda|fim calado|parada/.test(lower)) {
						if (lower.includes("devagar")) await pause(2000);
						await say("A Unidade A está livre ");
						await pause(3000);
						await say("nessas datas, e a resposta chegou até o fim.");
					} else if (lower.includes("travado")) {
						await pause(600_000);
					} else if (lower.includes("trabalhando")) {
						const toolCallId = `call_${++counter}`;
						writer.write({ type: "tool-input-start", toolCallId, toolName: "web_open" });
						writer.write({
							type: "tool-input-available",
							toolCallId,
							toolName: "web_open",
							input: { url: "https://example.com/rooms/example-listing-with-a-long-identifier" },
						});
						await pause(600_000);
					} else if (lower.includes("erro")) {
						throw new Error("scripted failure");
					} else if (lower.includes("nota")) {
						const files = last.parts.flatMap((p) => (p.type === "file" ? [p] : []));
						await tool(
							"received_files",
							{},
							{
								files: files.map((f, index) => ({
									index,
									name: f.filename ?? `anexo-${index + 1}`,
									type: f.mediaType,
									bytes: fileSize(f.url),
								})),
							},
						);
						const path = "/documents/notas-fiscais/2026/12/2026-12-17-casa-de-materiais-1042.pdf";
						await tool(
							"archive_file",
							{ index: 0, path },
							{ archived: path.slice(1), bytes: 48213, link_for_pages: `(s3:${path.slice(1)})` },
						);
						await tool(
							"knowledge_page",
							{ path: "financeiro/compras/2026-12", name: "Compras 2026-12" },
							{ ok: true, path: "financeiro/compras/2026-12" },
						);
						await say(
							`Nota registrada: Casa de Materiais, 17/12/2026, R$ 184,90 (${files.length} arquivo${files.length === 1 ? "" : "s"} recebido${files.length === 1 ? "" : "s"}). Arquivada em documents/notas-fiscais/2026/12/2026-12-17-casa-de-materiais-1042.pdf. Reembolso: não.`,
						);
					} else if (lower.includes("quanto")) {
						await tool(
							"web_open",
							{
								url: "https://example.com/rooms/example-listing-with-a-long-identifier?check_in=2027-01-10&check_out=2027-01-13&adults=2",
							},
							{ title: "Unidade A · site", note: "página lida" },
						);
						await tool("web_read", {}, { title: "Unidade A · site", text: "x".repeat(3000) });
						await say(
							[
								"**Unidade A**, de 10 a 13 de janeiro de 2027, 2 adultos, sem pet: **disponível**.",
								"",
								"| Noite | Diária nossa | Situação |",
								"|---|---:|---|",
								"| 10/01 | R$ 780,00 | livre |",
								"| 11/01 | R$ 780,00 | livre |",
								"| 12/01 | R$ 720,00 | livre |",
								"",
								"Para o hóspede, no site: **R$ 2.735,00** no total, com taxa de limpeza (R$ 180,00) e taxa de serviço do site (R$ 355,00).",
								"",
								"**Unidade B**, mesmas datas: **indisponível**, há uma reserva de 11 a 14 de janeiro.",
								"",
								"| Noite | Diária nossa | Situação |",
								"|---|---:|---|",
								"| 10/01 | R$ 690,00 | livre |",
								"| 11/01 | R$ 690,00 | reservada |",
								"| 12/01 | R$ 690,00 | reservada |",
								"",
								"Observações:",
								"",
								"- Os valores foram lidos agora na tela do site, não de memória.",
								"- A estadia mínima da Unidade A nessa semana é de 2 noites.",
								"- Se quiser, cotamos outra data ou outro número de hóspedes.",
							].join("\n"),
						);
					} else if (lower.includes("vence")) {
						await say(
							[
								"Contas da empresa em dezembro de 2026:",
								"",
								"| Documento | Vencimento | Valor | Situação |",
								"|---|---|---:|---|",
								"| Energia elétrica | 20/12/2026 | R$ 412,30 | Pagamento confirmado[^1] |",
								"| Internet | 25/12/2026 | R$ 189,90 | Aguardando pagamento |",
								"",
								"[^1]: Conferido no extrato de 18/12/2026.",
							].join("\n"),
						);
					} else if (lower.includes("compra")) {
						await tool("knowledge_read", { path: "financeiro/compras/2026-12" }, { page: "Compras 2026-12" });
						await say(
							[
								"Em dezembro de 2026 foram **3 compras**, somando **R$ 1.214,40**:",
								"",
								"| Data | Fornecedor | CNPJ/CPF | Nota | Itens | Categoria | Casa | Total (R$) | Pago por | Reembolso | Documento |",
								"|---|---|---|---|---|---|---|---:|---|---|---|",
								"| 17/12/2026 | **Casa** de Materiais | 12.345.678/0001-90 | 1042 | Fechadura (ver [catálogo](https://example.com/catalogo)), 4 parafusos | manutenção | A | 184,90 | Operador | não | s3:documents/notas-fiscais/2026/12/2026-12-17-casa-de-materiais-1042.pdf |",
								"| 12/12/2026 | Mercado local | 98.765.432/0001-10 | 2217 | Café, detergente, sacos de lixo | limpeza | todas | 312,50 | Equipe | pendente | s3:documents/notas-fiscais/2026/12/2026-12-12-mercado-local-2217.jpg |",
								"| 03/12/2026 | Loja de tecidos | 11.222.333/0001-44 | 877 | Jogo de lençóis casal (4) | enxoval | B | 717,00 | Operador | não | s3:documents/notas-fiscais/2026/12/2026-12-03-loja-de-tecidos-877.pdf |",
								"",
								"O reembolso de R$ 312,50 à Equipe está pendente.",
							].join("\n"),
						);
					} else if (lower.includes("documento")) {
						await tool(
							"knowledge_search",
							{ query: "contrato de comodato" },
							{ results: [{ path: "documentos/comodato" }] },
						);
						await tool(
							"mastra_workspace_list_files",
							{ path: "/documents/contratos" },
							{ entries: ["comodato.pdf"] },
							true,
						);
						await tool(
							"document_link",
							{ path: "/documents/contratos/comodato.pdf" },
							{
								link: "https://example.com/documents/contratos/comodato.pdf",
								valid_for: "7 dias",
							},
						);
						await say("Achei o contrato de comodato. O link abaixo vale por 7 dias.");
					} else {
						await say("Entendi o que você pediu. Posso fazer isso agora, é só confirmar.");
					}
					writer.write({ type: "finish", finishReason: "stop" });
				} catch (error) {
					if (!(error instanceof Aborted)) throw error;
				} finally {
					// The run is over when its last chunk is written: the browser may start the next turn at once.
					release();
				}
			},
		});
	}

	/** Suspends the run on its next question, in the stored message and in the stream. */
	function ask(pending: Pending, chunks: UIMessageChunk[]) {
		const toolCallId = `call_${++counter}`;
		const input = pending.form ? { questions: pending.questions } : pending.questions[pending.answers.length];
		const data = { runId: pending.runId, toolCallId, toolName: "ask_user", suspendPayload: input };
		pending.toolCallId = toolCallId;
		// Like a history rebuilt from memory: the stored data part has no id.
		pending.message.parts.push(
			{ type: "tool-ask_user", toolCallId, state: "input-available", input },
			{ type: "data-tool-call-suspended", data },
		);
		chunks.push(
			{ type: "tool-input-available", toolCallId, toolName: "ask_user", input },
			{ type: "data-tool-call-suspended", id: toolCallId, data },
		);
	}

	/** Takes the answer (none: skipped) and goes on to the next question or to the end of the run. */
	function resume(thread: Thread, pending: Pending, answers?: (string | string[] | null)[]) {
		const { toolCallId, message, form, questions } = pending;
		const output = !answers ? { skipped: true } : form ? { answers } : { answer: answers[0] };
		const chunks: UIMessageChunk[] = [];
		message.parts = message.parts.map((part) => {
			if (part.type === "tool-ask_user" && "toolCallId" in part && part.toolCallId === toolCallId)
				return { ...part, state: "output-available", output } as UIMessage["parts"][number];
			if (part.type !== "data-tool-call-suspended" || !("data" in part)) return part;
			const data = part.data as { toolCallId: string };
			if (data.toolCallId !== toolCallId) return part;
			const resumed = { ...data, resumed: true };
			chunks.push({ type: "data-tool-call-suspended", id: toolCallId, data: resumed });
			return { ...part, data: resumed };
		});
		chunks.push({ type: "tool-output-available", toolCallId, output });
		for (const answer of answers ?? (form ? questions.map(() => null) : [null]))
			pending.answers.push(answer === null ? "sem resposta" : [answer].flat().join(", "));
		if (pending.answers.length < pending.questions.length) ask(pending, chunks);
		else {
			const text = `Anotado: ${pending.answers.join(" · ")}.`;
			const id = `t${++counter}`;
			message.parts.push({ type: "text", text, state: "done" });
			chunks.push({ type: "text-start", id }, { type: "text-delta", id, delta: text }, { type: "text-end", id });
			thread.pending = undefined;
		}
		return chunks;
	}

	/** The stored message is already up to date: the stream only tells the browser. */
	function replay(pending: Pending, chunks: UIMessageChunk[], wait: number, signal: AbortSignal) {
		return createUIMessageStreamResponse({
			stream: createUIMessageStream({
				execute: async ({ writer }) => {
					writer.write({ type: "start", messageId: pending.message.id });
					await sleep(wait, signal);
					for (const chunk of chunks) writer.write(chunk);
					writer.write({ type: "finish", finishReason: "stop" });
				},
			}),
			headers: { "x-agent-chat-run": pending.runId },
		});
	}

	return async (req) => {
		const url = new URL(req.url);
		const path = url.pathname.replace(/^\/api\/(full|minimal)/, "");
		const name = "Dev";
		if (minimal && path !== "/chat" && !path.endsWith("/messages")) return fail("not_found", 404);
		if (req.method === "POST" && path === "/transcribe")
			return url.searchParams.has("warm")
				? new Response(null, { status: 204 })
				: json({ text: "A diária no site subiu?" });
		if (req.method === "GET" && path === "/threads") {
			const mine = [...threads.values()]
				.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
				.map((t) => ({ id: t.id, title: t.title, archived: t.archived, updatedAt: t.updatedAt.toISOString() }));
			const running = current ? { by: name, thread: current.thread, run: current.run } : null;
			return json({ threads: mine, running });
		}

		if (req.method === "POST" && path === "/chat") {
			if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return fail("too_large", 413);
			let body: Record<string, unknown>;
			try {
				body = await req.json();
			} catch {
				return fail("invalid", 400);
			}
			const questions = !minimal && req.headers.get("x-agent-questions") === "1";
			if ("toolCallId" in body) {
				const { id, runId, toolCallId, answer, answers, skip, ...rest } = body;
				const skipped = skip === true && answer === undefined && answers === undefined;
				if (!questions || Object.keys(rest).length || (!skipped && skip !== undefined)) return fail("invalid", 400);
				const thread = threads.get(String(id));
				const pending = thread?.pending;
				if (!thread || !pending || pending.runId !== runId || pending.toolCallId !== toolCallId)
					return fail("not_pending", 409);
				const values = skipped
					? undefined
					: pending.form
						? formAnswers(pending.questions, answers)
						: [answerOf(pending.questions[pending.answers.length], answer)];
				if (!skipped && !values?.every((value) => value !== undefined)) return fail("invalid", 400);
				thread.updatedAt = new Date();
				return replay(pending, resume(thread, pending, values as (string | string[] | null)[]), delay, req.signal);
			}
			const messages = Array.isArray(body.messages) ? (body.messages as UIMessage[]) : [];
			const last = messages.at(-1);
			if (
				typeof body.id !== "string" ||
				!THREAD_ID.test(body.id) ||
				!last ||
				last.role !== "user" ||
				!Array.isArray(last.parts)
			) {
				return fail("invalid", 400);
			}
			const existing = threads.get(body.id);
			if (existing?.pending) return fail("pending_question", 409);
			const text = textOf(last);
			if (text.includes("ocupado") || (!minimal && current))
				return fail("busy", 409, { by: current ? name : "Equipe" });

			const thread = existing ?? {
				id: body.id,
				title: typeof body.title === "string" ? body.title.trim().slice(0, 80) : "",
				updatedAt: new Date(),
				messages: [],
			};
			thread.messages.push(last);
			thread.updatedAt = new Date();
			threads.set(thread.id, thread);

			const lower = text.toLowerCase();
			const asked = lower.includes("entrevista")
				? INTERVIEW
				: lower.includes("pergunta aberta")
					? OPEN_QUESTION
					: lower.includes("formulário")
						? FORM
						: undefined;
			if (questions && asked) {
				const pending: Pending = {
					runId: crypto.randomUUID(),
					toolCallId: "",
					message: { id: `reply-${++counter}`, role: "assistant", parts: [] },
					questions: asked,
					form: asked === FORM,
					answers: [],
				};
				const chunks: UIMessageChunk[] = [];
				ask(pending, chunks);
				thread.pending = pending;
				thread.messages.push(pending.message);
				return replay(pending, chunks, lower.includes("devagar") ? 3000 : delay, req.signal);
			}

			const controller = new AbortController();
			const runId = crypto.randomUUID();
			if (minimal) req.signal.addEventListener("abort", () => controller.abort(), { once: true });
			const release = () => {
				if (current?.run === runId) current = undefined;
			};
			const [forResponse, rest] = script(text, last, controller.signal, release).tee();
			const [forStore, live] = rest.tee();
			if (!minimal) current = { thread: thread.id, run: runId, controller, live };
			// Like the real API: the run ends and is stored whether or not the browser is still reading.
			void (async () => {
				let reply: UIMessage | undefined;
				for await (const snapshot of readUIMessageStream({ stream: forStore })) reply = snapshot;
				if (reply?.parts.length) thread.messages.push({ ...reply, id: `reply-${++counter}` });
				thread.updatedAt = new Date();
			})();
			return createUIMessageStreamResponse({
				stream: lower.includes("queda")
					? cut(forResponse, "break")
					: lower.includes("fim calado")
						? cut(forResponse, "close")
						: lower.includes("parada")
							? cut(forResponse, "hang")
							: forResponse,
				keepAliveMs: 15_000,
				headers: { "x-agent-chat-run": runId },
			});
		}

		const match = /^\/threads\/([^/]+)(\/messages|\/stream|\/stop)?$/.exec(path);
		if (match) {
			const [, id = "", action] = match;
			if (!THREAD_ID.test(id)) return fail("not_found", 404);
			const thread = threads.get(id);
			const running = current?.thread === id;

			if (req.method === "GET" && action === "/stream") {
				if (!current || current.thread !== id || current.run !== url.searchParams.get("run"))
					return new Response(null, { status: 204 });
				// The branch kept aside holds the turn from its beginning: each reader takes a copy.
				const [stream, live] = current.live.tee();
				current.live = live;
				return createUIMessageStreamResponse({
					stream,
					keepAliveMs: 15_000,
					headers: { "x-agent-chat-run": current.run },
				});
			}
			if (req.method === "GET" && action === "/messages") {
				if (thread?.title.includes("carregando")) await sleep(2500, req.signal);
				const messages = (thread?.messages ?? []).map((m) => ({
					...m,
					parts: m.parts.map((p) => (p.type === "file" && p.url.startsWith("data:") ? { ...p, url: "" } : p)),
				}));
				return json({ messages, running, run: current?.thread === id ? current.run : null });
			}
			if (!thread) return fail("not_found", 404);
			if (req.method === "POST" && action === "/stop") {
				let wanted: unknown;
				try {
					wanted = ((await req.json()) as { run?: unknown }).run;
				} catch {
					return fail("invalid", 400);
				}
				if (typeof wanted !== "string" || !wanted) return fail("invalid", 400);
				if (current?.thread === id && current.run === wanted) {
					current.controller.abort();
					return json({ stopped: true });
				}
				return json({ stopped: false });
			}
			if (req.method === "PATCH" && !action) {
				if (running) return fail("busy", 409, { by: name });
				const { title, archived } = await req.json();
				if (typeof title === "string" && title.trim() && title.length <= 80) thread.title = title.trim();
				else if (typeof archived === "boolean") thread.archived = archived;
				else return fail("invalid", 400);
				return json({ updated: true });
			}
			if (req.method === "DELETE" && !action) {
				if (running) return fail("busy", 409, { by: name });
				threads.delete(id);
				return json({ deleted: true });
			}
		}
		return fail("not_found", 404);
	};
}
