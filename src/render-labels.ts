/** Labels of the message parts, code blocks and the internal UI primitives. */
export function renderLabels() {
	return {
		toolRunning: "Em andamento",
		toolFailed: "Não concluído",
		toolDone: "Concluído",
		toolInput: "Entrada",
		toolOutput: "Saída",
		scrollableTable: "Tabela com rolagem horizontal",
		footnotes: "Notas",
		footnoteBack: (reference: number, rereference: number) =>
			`Voltar à referência ${reference + 1}${rereference > 1 ? `-${rereference}` : ""}`,
		plainTextCode: "Texto",
		copyCode: "Copiar código",
		showMore: "Mostrar mais",
		showLess: "Mostrar menos",
		copied: "Copiado",
		copyFailed: "Não foi possível copiar.",
		scrollToStart: "Ir para a primeira mensagem",
		sidebarTitle: "Conversas",
		sidebarDescription: "Histórico de conversas.",
		close: "Fechar",
		loading: "Carregando",
	};
}
