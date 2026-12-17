import { Block, Helpers } from './common';

export default (h: Helpers): Block[] => {
	const { hl, icon, title, h2, h4, text, bullet, toggle, link, callout } = h;
	return [
		icon('🔌'),

		title(`AI Apps and Direct Sync`),
		h4(`<span>Release 0.58.0</span>`),
		text(``),
		text(`Connect Anytype to the AI apps you already use. Global P2P now syncs your devices directly with each other, and you can start a channel from an exported file. Chats and discussions show who's typing. Many fixes came from our community – thank you!`),
		text(``),
		callout(`Anytype now needs macOS 13 Ventura or newer. Macs on macOS 12 stay on version 0.57.`, '⚠️'),
		text(``),

		h2(`Connect Your AI Apps`),
		text(`To connect Claude, Codex, Cursor or another AI app to Anytype, open ${hl('Settings → AI apps & MCP')}. There's nothing extra to install. Each app gets its own key. You can see when it was last used and disconnect it at any time.`),
		text(`Connected apps can now archive, restore and delete objects, publish pages and check sync status.`),
		text(``),

		h2(`Global P2P Between Your Devices`),
		text(`Global P2P connects your devices directly, wherever they are – not just on the same Wi-Fi. They keep syncing even when the sync server is out of reach, and you can get files from your other devices before they're backed up.`),
		text(`The sync menu lists your devices, shows which are online and when each last synced, and lets you rename or hide them.`),
		text(``),

		h2(`Start a Channel from a File`),
		text(`Open the channel ${hl('+')} menu, choose ${hl('Import from file')} and pick a channel exported from Anytype. The new channel gets its content, name and widgets.`),
		text(``),

		h2(`See Who's Typing`),
		text(`Chats and discussions now show who's typing and what an AI agent is doing. To hide when you're typing, turn off ${hl(`Show others when I'm typing`)} in Personal settings.`),
		text(``),

		h2(`Quality of Life Improvements`),
		text(``),

		text(`<b>A Personalized Get Started Channel</b>`),
		text(`When you create an account, your Get Started channel matches what you choose: Team, Friends or Family, Community or Just me.`),
		text(``),

		text(`<b>Local API Settings</b>`),
		text(`The Local API lets other apps on your computer work with Anytype. Its settings now show whether it's running and let you turn it off or change its port.`),
		text(``),

		text(`<b>Deleted Comments Keep Their Replies</b>`),
		text(`A deleted comment now shows ${hl('Comment deleted')}, so the replies under it still make sense.`),
		text(``),

		text(`<b>Files Keep Their Names</b>`),
		text(`Files you paste or drag into a page or chat keep their original names.`),
		text(``),

		text(`<b>See Where Imported Pages Came From</b>`),
		text(`Pages imported from Notion or Markdown now show the page they were nested in.`),
		text(``),

		text(`<b>Board Columns and Graph Connections</b>`),
		text(`Boards hide the ${hl('No value')} column until a card needs it. In the graph, a single thicker line connects an object to the one it was created in.`),
		text(``),

		text(`<b>Vault Stays Open</b>`),
		text(`In a narrow window, the vault no longer closes each time you click a channel or object.`),
		text(``),

		text(`<b>First Launch After Updating</b>`),
		text(`The first time you open Anytype after updating, it upgrades how your data is stored on this device. This can take a little longer and needs some free disk space.`),
		text(``),

		h2(`Bug Fixes`),
		text(``),

		toggle(`<b>Editor & Blocks (5)</b>`, [
			bullet(`Pasting several blocks at the start of a block no longer deletes it or the blocks nested under it.`),
			bullet(`Pasted and imported text keeps bold, italic and other formatting in the right place.`),
			bullet(`Pasting or importing text now keeps invisible characters used in Persian and other languages.`),
			bullet(`Pasting formatted text into a table cell keeps its formatting. Thanks to @${link('https://github.com/anyproto/anytype-heart/pull/3333', 'Arif Amijoyo')} and @${link('https://github.com/anyproto/anytype-ts/issues/2321', 'Hanster')}!`),
			bullet(`You can type in text properties in an object header again.`),
		]),

		toggle(`<b>Chat & Messaging (5)</b>`, [
			bullet(`A new one-to-one chat reaches the other person right away. Thanks to @${link('https://github.com/anyproto/anytype-heart/pull/3307', 'Nikita Rydanov')}!`),
			bullet(`Replying no longer repeats the quoted message when new messages arrive. Thanks to @${link('https://github.com/anyproto/anytype-ts/pull/2455', 'Nikita Rydanov')}!`),
			bullet(`The reply preview stays when you jump to the bottom of a chat.`),
			bullet(`Messages no longer include stray HTML tags when you use macOS Writing Tools.`),
			bullet(`In discussions, nested replies appear in the right thread and their unread badges clear.`),
		]),

		toggle(`<b>Sync & Files (5)</b>`, [
			bullet(`Sync resumes when a Windows PC wakes from sleep. The membership page no longer gets stuck loading. Thanks to @${link('https://community.anytype.io/t/31317', 'Perlsowisdom')}!`),
			bullet(`M4A and M4B files are now treated as audio, not video. Thanks to @${link('https://github.com/anyproto/anytype-heart/pull/3330', 'Sayantan Ghosh')} and @${link('https://github.com/anyproto/anytype-ts/issues/2412', 'paclarap')}!`),
			bullet(`Files transfer more reliably between devices on the same Wi-Fi.`),
			bullet(`Changing a Type's layout in a shared channel no longer slows Anytype down.`),
			bullet(`Large imports no longer crash or time out on some Macs. Thanks to @${link('https://github.com/anyproto/anytype-ts/issues/2440', 'Kohei Sato')}!`),
		]),

		toggle(`<b>Channels & Sharing (4)</b>`, [
			bullet(`Shared channels no longer appear private after a restart, so owners can still manage members, invites and ${hl('Transfer ownership')}.`),
			bullet(`If your plan allows upgrades, storage and member limit banners show ${hl('Upgrade')} again.`),
			bullet(`If you're removed from a channel, Anytype stops trying to sync it.`),
			bullet(`Apps connected to Anytype, such as Raycast, now show the other person's name and picture for one-to-one chats. Thanks to @${link('https://github.com/anyproto/anytype-heart/pull/3308', 'Jannis Metrikat')}!`),
		]),

		toggle(`<b>Keyboard & Window (2)</b>`, [
			bullet(`When you type in Japanese or another language that uses an input method, pressing ${hl('Enter')} to confirm text no longer sends the message. Thanks to @${link('https://github.com/anyproto/anytype-ts/pull/2446', 'Kohei Sato')}!`),
			bullet(`On macOS 27, resizing the window in dark mode no longer shows white strips.`),
		]),

		toggle(`<b>Miscellaneous (3)</b>`, [
			bullet(`On some Linux systems, Anytype no longer crashes at login. Thanks to @${link('https://github.com/anyproto/anytype-ts/pull/2308', 'Arthur Vale')} and @${link('https://github.com/anyproto/anytype-ts/issues/2236', 'Richard')}!`),
			bullet(`If an update fails to download, Anytype keeps checking for updates, and ${hl('Retry')} starts a fresh check.`),
			bullet(`We improved security across the app.`),
		]),
	];
};
