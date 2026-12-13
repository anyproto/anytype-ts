import { describe, expect, it } from 'vitest';
import * as I from 'Interface';
import { collectChatDependencyIds } from './chatDependencies';

const mark = (type: I.MarkType, param: string): I.Mark => ({ type, param, range: { from: 0, to: 1 } });
const message = (id: string, target: string, marks: I.Mark[] = []) => ({
	id,
	attachments: [ { type: I.AttachmentType.File, target } ],
	content: { text: 'x', style: I.TextStyle.Paragraph, marks },
} as I.ChatMessage);

describe('collectChatDependencyIds', () => {
	it('does not append the reply to the live window on repeated message events', () => {
		const reply = message('a', 'file-a');
		const list = Object.freeze([ reply, message('b', 'file-b') ]);

		for (let i = 0; i < 3; i++) {
			expect(collectChatDependencyIds(list, reply, [], [])).toEqual([ 'file-a', 'file-b' ]);
		};
	});

	it('includes dependencies of a reply outside the incoming page without changing the page', () => {
		const page = Object.freeze([ message('b', 'file-b') ]);
		const reply = message('a', 'file-a', [ mark(I.MarkType.Mention, 'participant') ]);

		expect(collectChatDependencyIds(page, reply, [], [])).toEqual([ 'file-b', 'file-a', 'participant' ]);
	});

	it('keeps dependencies of both a snapshot and a newer reply with the same ID', () => {
		const page = [ message('a', 'old') ];
		const reply = message('a', 'new');

		expect(collectChatDependencyIds(page, reply, [], [])).toEqual([ 'old', 'new' ]);
	});

	it('keeps files before references and excludes temporary files, empty IDs and unrelated marks', () => {
		const files = Object.freeze([ { id: 'upload', isTmp: true }, { id: 'draft' } ]);
		const marks = Object.freeze([ mark(I.MarkType.Object, 'page'), mark(I.MarkType.Link, 'url') ]);
		const list = [ message('a', 'file', [ mark(I.MarkType.Mention, 'person'), mark(I.MarkType.Object, '') ]) ];

		expect(collectChatDependencyIds(list, null, files, marks)).toEqual([ 'draft', 'file', 'page', 'person' ]);
	});
});
