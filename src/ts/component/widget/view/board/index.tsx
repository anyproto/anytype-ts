import React, { forwardRef, useEffect, useState, useImperativeHandle } from 'react';
import Group from './group';
import * as I from 'Interface';

interface WidgetViewBoardRefProps {
	load: (searchIds: string[]) => void;
};

const WidgetViewBoard = forwardRef<WidgetViewBoardRefProps, I.WidgetViewComponent>((props, ref) => {

	const { rootId, block, getView, getObject, getViewLimit, isPreview } = props;
	const view = getView();
	const object = getObject();
	const blockId = J.Constant.blockId.dataview;
	const [ searchIds, setSearchIds ] = useState<string[]>(null);
	const limit = getViewLimit();

	const load = (searchIds: string[]) => {
		if (view && view.groupRelationKey) {
			Dataview.loadGroupList(rootId, blockId, view.id, object);
		};

		setSearchIds(searchIds);
	};

	// "No value" always stays mounted, even while it has no objects or is past the limit,
	// so its own subscription keeps its count current for this view (GO-7638)
	const { groups, drawnIds } = Dataview.getWidgetGroups(rootId, blockId, view.id, isPreview ? 0 : limit);

	useEffect(() => load(searchIds), []);
	useEffect(() => load(searchIds), [ view?.id ]);

	useImperativeHandle(ref, () => ({
		load,
	}));

	return (
		<div className="body">
			{groups.map(group => (
				<Group 
					key={`widget-${view.id}-group-${block.id}-${view.groupRelationKey}-${group.id}`}
					{...props}
					{...group}
					isHiddenRow={!drawnIds.has(group.id)}
					searchIds={searchIds}
				/>
			))}
		</div>
	);

});

export default WidgetViewBoard;
