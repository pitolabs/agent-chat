/** What the composer says about a quoted passage, the message queue and the message limit. */
export function queueLabels() {
	return {
		removeQuote: "Tirar a citação",
		sendOptions: "Enviar: agora ou na fila",
		sendNow: "Enviar agora",
		sendNowHint: "Interrompe a resposta e envia",
		enqueue: "Pôr na fila",
		enqueueHint: "Vai quando a resposta acabar",
		queued: (n: number) => (n === 1 ? "1 mensagem na fila" : `${n} mensagens na fila`),
		queuePaused: "pausada",
		queueWaiting: "vai quando a resposta acabar",
		queueResume: "Retomar",
		queuedFiles: (n: number) => (n === 1 ? "1 arquivo" : `${n} arquivos`),
		queuedFilesOnly: "(arquivos)",
		queuePromoteTitle: "Enviar agora (interrompe a resposta)",
		queueRemove: "Tirar da fila",
		remaining: (n: number) => (n === 1 ? "Falta 1 mensagem nesta conversa" : `Faltam ${n} mensagens nesta conversa`),
		limitReached: (max: number) => `Esta conversa chegou a ${max} mensagens.`,
		limitHint: "Para as respostas continuarem boas, siga numa conversa nova: ela começa com um resumo desta.",
		limitContinue: "Continuar em nova conversa",
		limitContinuing: "Resumindo…",
	};
}
