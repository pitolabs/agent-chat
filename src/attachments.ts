import type { FileUIPart } from "ai";
import type { Labels } from "./labels.ts";
import type { AttachmentPolicy } from "./types.ts";

const types = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
const MiB = 1024 * 1024;
export const defaultAttachments: AttachmentPolicy = {
	accept: types.join(","),
	camera: types.slice(1).join(","),
	maxFiles: 5,
	maxFileBytes: 10 * MiB,
	maxTotalBytes: 20 * MiB,
	accepts: (file) => types.includes(file.type),
	toPart: filePart,
};
export function attachmentError(policy: AttachmentPolicy, file: File, count: number, total: number, labels: Labels) {
	if (!policy.accepts(file)) return labels.attachmentType;
	if (file.size > policy.maxFileBytes) return labels.attachmentTooBig(policy.maxFileBytes / MiB);
	if (count >= policy.maxFiles) return labels.attachmentCount(policy.maxFiles);
	if (total + file.size > policy.maxTotalBytes) return labels.attachmentTotal(policy.maxTotalBytes / MiB);
}
export function filePart(file: File): Promise<FileUIPart> {
	const { promise, resolve, reject } = Promise.withResolvers<FileUIPart>();
	const reader = new FileReader();
	reader.onload = () =>
		resolve({
			type: "file",
			mediaType: file.type,
			filename: Array.from(file.name).slice(0, 100).join(""),
			url: String(reader.result),
		});
	reader.onerror = reject;
	reader.readAsDataURL(file);
	return promise;
}
