import { dictationLabels } from "./dictation-labels.ts";
import { queueLabels } from "./queue-labels.ts";
import { renderLabels } from "./render-labels.ts";
import { replyLabels } from "./reply-labels.ts";
import { shellLabels } from "./shell-labels.ts";
export type Labels = typeof defaults & { disclaimer?: string };
const defaults = buildLabels("");
export function defaultLabels(name: string): Labels {
	return buildLabels(name);
}
function buildLabels(name: string) {
	return {
		...shellLabels(name),
		...dictationLabels(name),
		...renderLabels(),
		...replyLabels(),
		...queueLabels(),
		reload: "Recarregar",
		other: "Outro",
		recommended: "Recomendada",
		skip: "Pular",
		skipped: "Pulada",
		sendAnswer: "Enviar resposta",
		sendAnswers: "Enviar respostas",
		unanswered: "Sem resposta",
		answer: "Sua resposta",
		multiple: "Marque uma ou mais opções.",
		questionRetry: "Não foi possível confirmar a resposta. Confira a conversa antes de tentar novamente.",
		questionPending: "A resposta não foi registrada. Tente novamente.",
		questionExpired: "Esta pergunta não está mais disponível.",
		locale: "pt-BR",
		placeholder: "Escreva uma mensagem…",
		emptyTitle: "Como posso ajudar?",
		emptyDescription: "",
		messages: "Mensagens",
		message: "Mensagem",
		stillWorking: `${name} ainda está trabalhando nesta conversa…`,
		failureBusy: (by: string) => `${name} está atendendo ${by} agora. Tente de novo em instantes.`,
		otherPerson: "outra pessoa",
		failureUnavailable: `${name} está fora do ar. Tente de novo em instantes.`,
		failureFailed: (detail?: string) =>
			detail
				? `Não consegui responder: ${detail}.`
				: `${name} não conseguiu terminar a resposta. Tente de novo em instantes.`,
		failureNetwork: `A conexão caiu. ${name} pode ter concluído o pedido. Atualize a conversa antes de enviar de novo.`,
		refreshConversation: "Atualizar conversa",
		failureTooLarge: "Os anexos passaram do limite. Envie arquivos menores.",
		attachmentType: "Anexe arquivos PDF, JPEG, PNG ou WebP.",
		attachmentTooBig: (mb: number) => `Cada anexo pode ter até ${mb} MB.`,
		attachmentCount: (n: number) => `Você pode anexar até ${n} arquivos.`,
		attachmentTotal: (mb: number) => `Os anexos podem somar até ${mb} MB.`,
		attachmentReadError: "Não foi possível ler os anexos.",
		image: "Imagem",
		pdf: "PDF",
		file: "Arquivo",
		removeFile: (file: string) => `Remover ${file}`,
		openFile: (file: string) => `Abrir ${file}`,
		attachments: "Anexos",
		attachFiles: "Anexar arquivos",
		dropFiles: "Solte os arquivos para anexar",
		takePhoto: "Tirar foto",
		stopFailed: "Não foi possível parar a resposta.",
		pollError: "A conexão caiu. Vamos tentar de novo.",
		stop: "Parar",
		stopping: "Parando…",
		stoppedByYou: "Interrompido por você",
		thinking: "Pensando",
		scrollToLast: "Ir para a última mensagem",
		send: "Enviar mensagem",
		copyAnswer: "Copiar resposta",
		copyMessage: "Copiar mensagem",
		savedTake: (duration: string) => `Ditado guardado (${duration}), ainda sem texto`,
		unfinished: "A transcrição não chegou a terminar.",
		transcribe: "Transcrever",
		discard: "Descartar",
		stopTranscription: "Interromper transcrição",
		stopTranscriptionTitle: "Interromper transcrição: a gravação fica guardada",
		cancelDictation: "Cancelar ditado",
		transcribing: "Transcrevendo…",
		recording: "Gravando, ",
		finishDictation: "Concluir ditado",
		finishDictationTitle: "Concluir ditado: o texto fica na mensagem",
		sendDictation: "Enviar ditado",
		dictate: "Ditar mensagem",
	};
}
