import { beforeAll, describe, expect, it } from 'vitest';
import * as I from 'Interface';
import { U } from 'Lib';
import { convertMarkdownBlock } from './markdownBlock';

beforeAll(() => {
	(globalThis as any).U = U;
});

const color = (from: number, to: number): I.Mark => ({
	type: I.MarkType.Color,
	param: 'red',
	range: { from, to },
});

const convert = (prefix: string, body: string, marks: I.Mark[], matchedStyle: I.TextStyle, currentStyle: I.TextStyle, pattern?: RegExp) => {
	const value = prefix + body;
	const match = value.match(pattern ?? /^([^\s]+\s)/);
	expect(match?.[0]).toBe(prefix);
	return convertMarkdownBlock(value, marks, match!, matchedStyle, currentStyle);
};

const headingPairs: [I.TextStyle, I.TextStyle, string][] = [
	[ I.TextStyle.Header1, I.TextStyle.ToggleHeader1, '#' ],
	[ I.TextStyle.Header2, I.TextStyle.ToggleHeader2, '##' ],
	[ I.TextStyle.Header3, I.TextStyle.ToggleHeader3, '###' ],
];

describe('Markdown block format conversions', () => {
	it.each(headingPairs)('preserves every colored character when converting heading %s to a toggle heading', (heading, toggleHeading) => {
		const body = 'Heading';
		const marks = [ color(2, 2 + body.length) ];
		expect(convert('> ', body, marks, I.TextStyle.Toggle, heading)).toEqual({
			style: toggleHeading,
			text: body,
			marks: [ color(0, body.length) ],
		});
		expect(marks).toEqual([ color(2, 2 + body.length) ]);
	});

	it.each(headingPairs)('preserves spans, overlap, and UTF-16 ranges when toggling heading %s', (heading, toggleHeading) => {
		const body = 'A😀Бé';
		const marks: I.Mark[] = [
			// Includes the removed prefix and only the first surviving character.
			color(0, 3),
			// A second color starts after the surrogate pair and includes the end.
			color(5, 2 + body.length),
			{ type: I.MarkType.BgColor, param: 'yellow', range: { from: 3, to: 2 + body.length } },
			{ type: I.MarkType.Link, param: 'https://example.com', range: { from: 3, to: 5 } },
			// A span entirely inside the consumed command must disappear.
			{ type: I.MarkType.Italic, param: '', range: { from: 0, to: 2 } },
		];
		expect(convert('> ', body, marks, I.TextStyle.Toggle, heading)).toEqual({
			style: toggleHeading,
			text: body,
			marks: [
				color(0, 1),
				color(3, body.length),
				{ type: I.MarkType.BgColor, param: 'yellow', range: { from: 1, to: body.length } },
				{ type: I.MarkType.Link, param: 'https://example.com', range: { from: 1, to: 3 } },
			],
		});
	});

	it.each(headingPairs)('uses the typed heading prefix when changing a plain toggle to heading %s', (heading, toggleHeading, marker) => {
		const prefix = marker + ' ';
		const body = 'Title';
		expect(convert(prefix, body, [ color(prefix.length, prefix.length + body.length) ], heading, I.TextStyle.Toggle)).toEqual({
			style: toggleHeading,
			text: body,
			marks: [ color(0, body.length) ],
		});
	});

	it.each(headingPairs)('keeps direct Markdown toggle heading %s conversion unchanged', (_heading, toggleHeading, marker) => {
		const prefix = marker + '> ';
		const body = 'Title';
		expect(convert(prefix, body, [ color(prefix.length, prefix.length + body.length) ], toggleHeading, I.TextStyle.Paragraph)).toEqual({
			style: toggleHeading,
			text: body,
			marks: [ color(0, body.length) ],
		});
	});

	const normal: [string, I.TextStyle][] = [
		[ '# ', I.TextStyle.Header1 ],
		[ '## ', I.TextStyle.Header2 ],
		[ '### ', I.TextStyle.Header3 ],
		[ '- ', I.TextStyle.Bulleted ],
		[ '[] ', I.TextStyle.Checkbox ],
		[ '1. ', I.TextStyle.Numbered ],
		[ '" ', I.TextStyle.Quote ],
		[ '> ', I.TextStyle.Toggle ],
	];

	it.each(normal)('keeps normal command %s conversion unchanged', (prefix, style) => {
		const body = 'Text';
		expect(convert(prefix, body, [ color(prefix.length, prefix.length + body.length) ], style, I.TextStyle.Paragraph)).toEqual({
			style,
			text: body,
			marks: [ color(0, body.length) ],
		});
	});

	it('preserves an emoji in the heading body instead of treating it as part of the command', () => {
		const body = '😀Title';
		const emoji: I.Mark = { type: I.MarkType.Emoji, param: '1f600', range: { from: 2, to: 4 } };
		expect(convert('> ', body, [ emoji ], I.TextStyle.Toggle, I.TextStyle.Header1)?.marks).toEqual([
			{ ...emoji, range: { from: 0, to: 2 } },
		]);
	});

	it('still refuses Markdown conversion when the command whitespace is in emoji markup', () => {
		const emoji: I.Mark = { type: I.MarkType.Emoji, param: '1f600', range: { from: 1, to: 2 } };
		expect(convert('> ', 'Title', [ emoji ], I.TextStyle.Toggle, I.TextStyle.Header3)).toBeNull();
	});

	it('still refuses Markdown conversion inside an inline code span', () => {
		const code: I.Mark = { type: I.MarkType.Code, param: '', range: { from: 0, to: 3 } };
		expect(convert('> ', 'Title', [ code ], I.TextStyle.Toggle, I.TextStyle.Header1)).toBeNull();
	});

	it('still clears marks for code fences with a language suffix', () => {
		const prefix = '```typescript ';
		expect(convert(prefix, 'const x = 1;', [ color(prefix.length, prefix.length + 5) ], I.TextStyle.Code, I.TextStyle.Paragraph, /^(```(typescript)?\s)/)).toEqual({
			style: I.TextStyle.Code,
			text: 'const x = 1;',
			marks: [],
		});
	});

	it('does not create marks in an empty resulting heading', () => {
		expect(convert('> ', '', [ color(0, 2) ], I.TextStyle.Toggle, I.TextStyle.Header1)).toEqual({
			style: I.TextStyle.ToggleHeader1,
			text: '',
			marks: [],
		});
	});
});
