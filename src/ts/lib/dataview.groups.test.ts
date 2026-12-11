import { describe, it, expect, beforeEach } from 'vitest';
import { observable, autorun, runInAction } from 'mobx';
import Dataview from './dataview';

/**
 * Coverage for GO-7638 / JS-9891: a board hides its "No value" column while that column has no objects.
 *
 * Heart always sends the `empty` group. It stays in the store and in the saved order;
 * only the column's own record subscription (total and record ids) decides whether it is drawn.
 */

const ROOT = 'root';
const BLOCK = 'dataview';
const VIEW = 'view';

// Keyed by both arguments, like the real record store
const key = (rootId: string, blockId: string) => `${rootId}|${blockId}`;
const subId = (groupId: string) => [ ROOT, BLOCK, groupId ].join('-');
const emptyKey = key(subId('empty'), '');

const meta = observable.map<string, number>();
const records = observable.map<string, string[]>();

let groups: any[] = [];
let groupOrder: any[] = [];

// Other boards, by root and block
const boards = new Map<string, { groups: any[], groupOrder: any[] }>();

(globalThis as any).U = {
	Common: {
		objectCopy: (o: any) => JSON.parse(JSON.stringify(o)),
	},
};

(globalThis as any).S = {
	Record: {
		getGroups: (rootId: string, blockId: string) => (key(rootId, blockId) == key(ROOT, BLOCK)) ? groups : (boards.get(key(rootId, blockId))?.groups || []),
		getGroupSubId: (rootId: string, blockId: string, groupId: string) => [ rootId, blockId, groupId ].join('-'),
		getMeta: (rootId: string, blockId: string) => ({ total: Number(meta.get(key(rootId, blockId))) || 0 }),
		getRecordIds: (rootId: string, blockId: string) => records.get(key(rootId, blockId)) || [],
	},
	Block: {
		getLeaf: (rootId: string, blockId: string) => {
			if (key(rootId, blockId) == key(ROOT, BLOCK)) {
				return { content: { groupOrder } };
			};

			const board = boards.get(key(rootId, blockId));
			return board ? { content: { groupOrder: board.groupOrder } } : null;
		},
	},
};

const reset = () => {
	runInAction(() => {
		meta.clear();
		records.clear();
	});
};

describe('Dataview.isGroupHiddenEmpty', () => {

	beforeEach(reset);

	it('should hide "No value" while its subscription reports no objects', () => {
		expect(Dataview.isGroupHiddenEmpty(ROOT, BLOCK, 'empty')).toBe(true);

		runInAction(() => meta.set(emptyKey, 0));
		expect(Dataview.isGroupHiddenEmpty(ROOT, BLOCK, 'empty')).toBe(true);
	});

	it('should show "No value" as soon as its total is above 0', () => {
		runInAction(() => meta.set(emptyKey, 2));
		expect(Dataview.isGroupHiddenEmpty(ROOT, BLOCK, 'empty')).toBe(false);
	});

	it('should show "No value" when it has records before the counters arrive', () => {
		runInAction(() => records.set(emptyKey, [ 'new-object' ]));
		expect(Dataview.isGroupHiddenEmpty(ROOT, BLOCK, 'empty')).toBe(false);
	});

	it('should read the subscription of the given root and block only', () => {
		runInAction(() => meta.set(key(subId('empty'), BLOCK), 3));
		expect(Dataview.isGroupHiddenEmpty(ROOT, BLOCK, 'empty')).toBe(true);

		// Two boards with opposite counts, observed at the same time
		const seen: string[] = [];
		const dispose = autorun(() => {
			seen.push([
				Dataview.isGroupHiddenEmpty(ROOT, BLOCK, 'empty'),
				Dataview.isGroupHiddenEmpty('other', BLOCK, 'empty'),
				Dataview.isGroupHiddenEmpty(ROOT, 'otherBlock', 'empty'),
			].join(' '));
		});

		runInAction(() => meta.set(key([ 'other', BLOCK, 'empty' ].join('-'), ''), 3));
		runInAction(() => records.set(key([ ROOT, 'otherBlock', 'empty' ].join('-'), ''), [ 'a' ]));

		dispose();

		expect(seen).toEqual([ 'true true true', 'true false true', 'true false false' ]);
	});

	it('should never hide option groups, even with no objects', () => {
		expect(Dataview.isGroupHiddenEmpty(ROOT, BLOCK, 'option1')).toBe(false);
	});

	it('should notify observers only when the visibility flips, not on every count change', () => {
		const seen: boolean[] = [];
		const dispose = autorun(() => {
			seen.push(Dataview.isGroupHiddenEmpty(ROOT, BLOCK, 'empty'));
		});

		runInAction(() => meta.set(emptyKey, 1));
		runInAction(() => meta.set(emptyKey, 2));
		runInAction(() => records.set(emptyKey, [ 'a', 'b' ]));
		runInAction(() => meta.set(emptyKey, 0));
		runInAction(() => records.set(emptyKey, []));

		dispose();

		expect(seen).toEqual([ true, false, true ]);
	});

});

describe('Dataview.getVisibleGroups', () => {

	beforeEach(() => {
		reset();

		groups = [
			{ id: 'option1' },
			{ id: 'empty' },
			{ id: 'option2' },
			{ id: 'option3', isHidden: true },
		];
		groupOrder = [];
	});

	it('should drop "No value" while it has no objects and keep empty option groups', () => {
		expect(Dataview.getVisibleGroups(ROOT, BLOCK, VIEW).map(it => it.id)).toEqual([ 'option1', 'option2' ]);
	});

	it('should put "No value" back at its saved position once it has objects', () => {
		groupOrder = [
			{
				viewId: VIEW,
				groups: [
					{ groupId: 'option2', index: 0 },
					{ groupId: 'option1', index: 1 },
					{ groupId: 'option3', index: 2 },
					{ groupId: 'empty', index: 3 },
				],
			},
		];

		expect(Dataview.getVisibleGroups(ROOT, BLOCK, VIEW).map(it => it.id)).toEqual([ 'option2', 'option1' ]);

		runInAction(() => meta.set(emptyKey, 1));
		expect(Dataview.getVisibleGroups(ROOT, BLOCK, VIEW).map(it => it.id)).toEqual([ 'option2', 'option1', 'empty' ]);
	});

	it('should read the groups and the saved order of the given board only', () => {
		const order = (ids: string[]) => [ { viewId: VIEW, groups: ids.map((groupId, index) => ({ groupId, index })) } ];

		groups = [ { id: 'option1' }, { id: 'option2' }, { id: 'mine' } ];
		groupOrder = order([ 'mine', 'option1', 'option2' ]);

		boards.set(key('other', BLOCK), { groups: [ { id: 'option1' }, { id: 'option2' }, { id: 'theirs' } ], groupOrder: order([ 'option2', 'theirs', 'option1' ]) });
		boards.set(key(ROOT, 'otherBlock'), { groups: [ { id: 'option1' }, { id: 'inline' } ], groupOrder: order([ 'inline', 'option1' ]) });

		expect(Dataview.getVisibleGroups(ROOT, BLOCK, VIEW).map(it => it.id)).toEqual([ 'mine', 'option1', 'option2' ]);
		expect(Dataview.getVisibleGroups('other', BLOCK, VIEW).map(it => it.id)).toEqual([ 'option2', 'theirs', 'option1' ]);
		expect(Dataview.getVisibleGroups(ROOT, 'otherBlock', VIEW).map(it => it.id)).toEqual([ 'inline', 'option1' ]);
		expect(Dataview.getVisibleGroups('unknown', BLOCK, VIEW)).toEqual([]);

		boards.clear();
	});

	it('should keep a hidden "No value" hidden when it has objects', () => {
		runInAction(() => meta.set(emptyKey, 3));
		groups[1].isHidden = true;

		expect(Dataview.getVisibleGroups(ROOT, BLOCK, VIEW).map(it => it.id)).toEqual([ 'option1', 'option2' ]);
	});

	it('should keep "No value" in the group lists used for rendering and order writes', () => {
		expect(Dataview.getGroups(ROOT, BLOCK, VIEW, true).map(it => it.id)).toContain('empty');
		expect(Dataview.getGroups(ROOT, BLOCK, VIEW, false).map(it => it.id)).toContain('empty');
	});

});

describe('Dataview.getWidgetGroups', () => {

	beforeEach(() => {
		reset();

		groups = [
			{ id: 'empty' },
			{ id: 'option1' },
			{ id: 'option2' },
			{ id: 'option3' },
		];
		groupOrder = [];
	});

	const ids = (list: any[]) => list.map(it => it.id);

	it('should not let an empty "No value" take a row, but keep it mounted', () => {
		const { groups: mounted, drawnIds } = Dataview.getWidgetGroups(ROOT, BLOCK, VIEW, 2);

		expect([ ...drawnIds ]).toEqual([ 'option1', 'option2' ]);
		expect(ids(mounted)).toEqual([ 'empty', 'option1', 'option2' ]);
	});

	it('should give "No value" a row once it has objects', () => {
		runInAction(() => meta.set(emptyKey, 1));

		const { groups: mounted, drawnIds } = Dataview.getWidgetGroups(ROOT, BLOCK, VIEW, 2);

		expect([ ...drawnIds ]).toEqual([ 'empty', 'option1' ]);
		expect(ids(mounted)).toEqual([ 'empty', 'option1' ]);
	});

	it('should keep "No value" mounted past the limit', () => {
		runInAction(() => meta.set(emptyKey, 1));
		groups = [ { id: 'option1' }, { id: 'option2' }, { id: 'empty' } ];

		const { groups: mounted, drawnIds } = Dataview.getWidgetGroups(ROOT, BLOCK, VIEW, 2);

		expect([ ...drawnIds ]).toEqual([ 'option1', 'option2' ]);
		expect(ids(mounted)).toEqual([ 'option1', 'option2', 'empty' ]);
	});

	it('should draw every visible group with no limit', () => {
		const { groups: mounted, drawnIds } = Dataview.getWidgetGroups(ROOT, BLOCK, VIEW, 0);

		expect([ ...drawnIds ]).toEqual([ 'option1', 'option2', 'option3' ]);
		expect(ids(mounted)).toEqual([ 'empty', 'option1', 'option2', 'option3' ]);
	});

	it('should not mount a "No value" the user has hidden', () => {
		groups[0].isHidden = true;

		const { groups: mounted } = Dataview.getWidgetGroups(ROOT, BLOCK, VIEW, 2);

		expect(ids(mounted)).toEqual([ 'option1', 'option2' ]);
	});

});

describe('Dataview.moveGroup', () => {

	const make = (ids: string[], hidden: string[]) => ids.map(id => ({ id, isHidden: hidden.includes(id) }));
	const ids = (list: any[]) => list.map(it => it.id);
	const isDrawn = (it: any) => !it.isHidden;

	it('should keep a hidden group at its index when drawn groups swap around it', () => {
		const list = make([ 'A', 'empty', 'B' ], [ 'empty' ]);

		// B dropped before A
		expect(ids(Dataview.moveGroup(list, 2, 0, isDrawn))).toEqual([ 'B', 'empty', 'A' ]);

		// A dropped after B
		expect(ids(Dataview.moveGroup(list, 0, 2, isDrawn))).toEqual([ 'B', 'empty', 'A' ]);
	});

	it('should keep the order of two hidden groups', () => {
		const list = make([ 'A', 'H', 'empty', 'B' ], [ 'H', 'empty' ]);

		expect(ids(Dataview.moveGroup(list, 3, 0, isDrawn))).toEqual([ 'B', 'H', 'empty', 'A' ]);
	});

	it('should leave the list as it was when the drawn order does not change', () => {
		const list = make([ 'A', 'empty', 'B' ], [ 'empty' ]);

		// A dropped just before B
		expect(ids(Dataview.moveGroup(list, 0, 1, isDrawn))).toEqual([ 'A', 'empty', 'B' ]);
	});

	it('should move groups as arrayMove does when every group is drawn', () => {
		const list = make([ 'empty', 'A', 'B', 'C' ], []);

		expect(ids(Dataview.moveGroup(list, 3, 1, isDrawn))).toEqual([ 'empty', 'C', 'A', 'B' ]);
		expect(ids(Dataview.moveGroup(list, 0, 2, isDrawn))).toEqual([ 'A', 'B', 'empty', 'C' ]);
	});

});
