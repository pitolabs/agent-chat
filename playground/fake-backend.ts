// The last message selects the scripted answer.
//   "ocupado" -> 409 busy; "erro" -> a stream error; "nota" -> received_files, archive_file, knowledge_page, a confirmation;
//   "quanto" -> web_open, then a long answer with tables; "documento" -> knowledge_search, a workspace tool, document_link;
//   "vence" -> a 4-column table (Documento, Vencimento, Valor, Situação) with a footnote;
//   "compra" -> a purchases table with the 11 columns of the manual's financeiro/compras pages;
//   "travado" -> a 200 stream that only says "start" and then nothing until stopped;
//   "trabalhando" -> a tool call that starts (web_open) and never finishes until stopped;
//   "aba fechada" -> web_open for 3 s, then an answer: a turn that ends by itself, read or not;
//   anything else -> two sentences.
// Contract of the run id: /chat answers with the header x-agent-chat-run (a uuid naming that turn), the history and the
// thread list carry it for the person's own running turn, and POST /threads/:id/stop needs {"run": "<uuid>"} (400
// without) and answers {"stopped":true} only while that run is the one running in that thread.
// The history of a thread whose title holds "carregando" is answered after 2.5 s (for tests of the loading state).
import { createUIMessageStream, createUIMessageStreamResponse, readUIMessageStream, type UIMessage } from "ai";

const THREAD_ID = /^app-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_BODY = 32 * 1024 * 1024;

interface Thread {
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

export function fakeBackend(minimal = false): (req: Request) => Promise<Response> {
	const delay = 150;
	const threads = new Map<string, Thread>();
	let current: { thread: string; run: string; controller: AbortController } | undefined;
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
			let body: { id?: unknown; messages?: unknown; title?: unknown };
			try {
				body = await req.json();
			} catch {
				return fail("invalid", 400);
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

			const controller = new AbortController();
			const run = { thread: thread.id, run: crypto.randomUUID(), controller };
			if (!minimal) current = run;
			else req.signal.addEventListener("abort", () => controller.abort(), { once: true });
			const release = () => {
				if (current === run) current = undefined;
			};
			const [forResponse, forStore] = script(text, last, controller.signal, release).tee();
			// Like the real API: the run ends and is stored whether or not the browser is still reading.
			void (async () => {
				let reply: UIMessage | undefined;
				for await (const snapshot of readUIMessageStream({ stream: forStore })) reply = snapshot;
				if (reply?.parts.length) thread.messages.push({ ...reply, id: `reply-${++counter}` });
				thread.updatedAt = new Date();
			})();
			return createUIMessageStreamResponse({
				stream: forResponse,
				keepAliveMs: 15_000,
				headers: { "x-agent-chat-run": run.run },
			});
		}

		const match = /^\/threads\/([^/]+)(\/messages|\/stop)?$/.exec(path);
		if (match) {
			const [, id = "", action] = match;
			if (!THREAD_ID.test(id)) return fail("not_found", 404);
			const thread = threads.get(id);
			const running = current?.thread === id;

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
