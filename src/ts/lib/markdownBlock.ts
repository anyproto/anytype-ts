import * as I from 'Interface';
import Mark from './mark';

const ToggleHeader: Partial<Record<I.TextStyle, I.TextStyle>> = {
	[I.TextStyle.Header1]: I.TextStyle.ToggleHeader1,
	[I.TextStyle.Header2]: I.TextStyle.ToggleHeader2,
	[I.TextStyle.Header3]: I.TextStyle.ToggleHeader3,
};

/**
 * Apply an already matched, anchored Markdown block command.
 * The typed prefix and target style are independent: typing "> " in H3
 * consumes two characters, even though its new style is ToggleHeader3.
 */
export const convertMarkdownBlock = (value: string, marks: I.Mark[], match: RegExpMatchArray, matchedStyle: I.TextStyle, currentStyle: I.TextStyle) => {
	const prefixLength = match[0].length;
	// Keep the code fence guard at its existing three-character delimiter.
	const markerLength = matchedStyle == I.TextStyle.Code ? 3 : prefixLength - 1;

	const isFirstEmoji = Mark.getInRange(marks, I.MarkType.Emoji, { from: markerLength, to: markerLength + 1 });
	const isFirstCode = Mark.getInRange(marks, I.MarkType.Code, { from: 0, to: 0 });
	if (isFirstEmoji || isFirstCode) {
		return null;
	};

	let style = matchedStyle;
	if (currentStyle == I.TextStyle.Toggle) {
		style = ToggleHeader[style] ?? style;
	} else
	if (style == I.TextStyle.Toggle) {
		style = ToggleHeader[currentStyle] ?? style;
	};

	return {
		style,
		text: value.slice(prefixLength),
		marks: style == I.TextStyle.Code ? [] : Mark.cutRange(marks, prefixLength, value.length),
	};
};
