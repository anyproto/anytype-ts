import * as I from 'Interface';

type DraftAttachment = { id: string; isTmp?: boolean };

/** Collect file and reference IDs without modifying the live chat window or a pending snapshot. */
export const collectChatDependencyIds = (
	list: readonly I.ChatMessage[],
	reply: I.ChatMessage | null,
	draftAttachments: readonly DraftAttachment[],
	draftMarks: readonly I.Mark[],
): string[] => {
	// A snapshot may contain an older version of the reply with the same ID but different dependencies.
	const messages = (reply && !list.includes(reply)) ? list.concat(reply) : list;
	const files = draftAttachments.filter(it => !it.isTmp).map(it => it.id);
	const marks = draftMarks.concat(messages.flatMap(it => it.content.marks || []));

	return files.concat(
		messages.flatMap(it => it.attachments || []).map(it => it.target),
		marks.filter(it => (it.type == I.MarkType.Object) || (it.type == I.MarkType.Mention)).map(it => it.param)
	).filter(Boolean);
};
