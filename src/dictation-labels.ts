/** What dictation says: the microphone, the recording and the transcription of it. */
export function dictationLabels(name: string) {
	return {
		microphoneDenied: `Permita o microfone para ${name} nas configurações do navegador.`,
		microphoneMissing: "Nenhum microfone encontrado.",
		microphoneInUse: "O microfone está em uso por outro app.",
		microphoneFailed: "Não foi possível usar o microfone.",
		recordingUnsupported: "Este navegador não permite gravar áudio aqui.",
		recorderFailed: "Este navegador não consegue gravar áudio.",
		recordingLimit: "Limite de 5 minutos: o ditado foi encerrado.",
		nothingHeard: "Não ouvi nada. Tente falar mais perto do microfone.",
		transcribeTimeout: "A transcrição demorou demais.",
		transcribeEmpty: "Não ouvi nada nesta gravação.",
		transcribeStopped: "A transcrição foi interrompida.",
		transcribeBusy: "O ditado está ocupado. Tente de novo em instantes.",
		transcribeTooLarge: "A gravação ficou longa demais.",
		transcribeUnreadable: "Não foi possível ler o áudio gravado.",
		transcribeUnavailable: "O ditado não está disponível agora.",
	};
}
