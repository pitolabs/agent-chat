import { FileIcon, FileTextIcon, ImageIcon, XIcon } from "lucide-react";
import { useAgentChat } from "./config.tsx";
import {
	Attachment,
	AttachmentAction,
	AttachmentActions,
	AttachmentContent,
	AttachmentDescription,
	AttachmentMedia,
	AttachmentTitle,
} from "./ui/attachment.tsx";

export function AttachmentChip({
	filename,
	mediaType,
	url,
	remove,
}: {
	filename?: string;
	mediaType: string;
	url: string;
	remove?: () => void;
}) {
	const { labels, onOpenAttachment } = useAgentChat();
	const image = mediaType.startsWith("image/");
	const preview = image && (url.startsWith("blob:") || /^data:image\/(jpeg|png|webp);base64,/.test(url));
	const kind = image ? labels.image : mediaType === "application/pdf" ? labels.pdf : labels.file;
	const name = filename || kind;
	const thumbnail = <img src={url} alt="" className="aspect-square size-full object-cover" />;
	return (
		<Attachment size="xs" className="w-45 flex-nowrap">
			<AttachmentMedia variant={preview ? "image" : "icon"}>
				{preview ? (
					onOpenAttachment ? (
						<button
							type="button"
							aria-label={labels.openFile(name)}
							title={labels.openFile(name)}
							className="size-full cursor-zoom-in outline-ring focus-visible:outline-2 focus-visible:-outline-offset-2"
							onClick={() => onOpenAttachment({ name, mediaType, url })}
						>
							{thumbnail}
						</button>
					) : (
						thumbnail
					)
				) : image ? (
					<ImageIcon />
				) : mediaType === "application/pdf" ? (
					<FileTextIcon />
				) : (
					<FileIcon />
				)}
			</AttachmentMedia>
			<AttachmentContent>
				<AttachmentTitle title={name}>{name}</AttachmentTitle>
				<AttachmentDescription>{kind}</AttachmentDescription>
			</AttachmentContent>
			{remove && (
				<AttachmentActions>
					<AttachmentAction type="button" aria-label={labels.removeFile(name)} onClick={remove}>
						<XIcon />
					</AttachmentAction>
				</AttachmentActions>
			)}
		</Attachment>
	);
}
