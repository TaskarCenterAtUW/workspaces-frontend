import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  changedStopLevels,
  commitProps,
  FAR_END_ALPHA,
  graphEntities,
  LEVEL_FILTER_ID,
  Rapid3LevelTools,
  REFERENCE_STYLE,
  referenceLegend,
  referencePaths,
  referenceUrls,
  STATION_HIGHLIGHT,
  undoLabel
} from '~/services/rapid3-levels';

// Rapid3LevelTools against a minimal fake of the Rapid 3 context: a two-layer
// graph (base + local edits), an editor that applies the actions it's given,
// and the FilterSystem methods the level filter wraps. It's shaped like Rapid
// 3.0.0-pre.3; `fakePre4Context` reshapes it like pre.4.

type Entity = { id: string; type: string; tags?: Record<string, string>; nodes?: string[]; loc?: [number, number] };

function fakeContext(entities: Entity[]) {
  const base = new Map(entities.map(entity => [entity.id, entity]));
  const local = new Map<string, Entity | undefined>();
  const graph = {
    base: { entities: base },
    local: { entities: local },
    hasEntity: (id: string) => (local.has(id) ? local.get(id) : base.get(id)),
    parentWays: (node: Entity) => [...new Set([...base.keys(), ...local.keys()])]
      .map(id => graph.hasEntity(id))
      .filter((e): e is Entity => Boolean(e) && e!.type === 'way' && e!.nodes!.includes(node.id))
  };

  const listeners = new Map<string, ((...args: any[]) => void)[]>();
  const editor = {
    staging: { graph },
    on: (event: string, fn: (...args: any[]) => void) => listeners.set(event, [...(listeners.get(event) ?? []), fn]),
    perform: vi.fn((...actions: ((g: typeof graph) => void)[]) => actions.forEach(action => action(graph))),
    commit: vi.fn(),
    commitAppend: vi.fn(),
    getUndoAnnotation: () => 'Changed tags',
    /** Test helper: fires an editor event's listeners. */
    emit: (event: string, ...args: unknown[]) => (listeners.get(event) ?? []).forEach(fn => fn(...args))
  };
  const filters = {
    _forceVisible: new Set<string>(),
    isHidden: vi.fn((_entity: unknown, _graph: unknown, _geometry: string): string | null => null),
    filterScene: vi.fn((list: Entity[], _graph: unknown) => list),
    emit: vi.fn()
  };

  return {
    graph,
    local,
    systems: {
      editor,
      filters,
      map: { fitEntitiesEase: vi.fn() },
      gfx: { immediateRedraw: vi.fn() }
    },
    modes: { 'browse': {}, 'select-osm': {}, 'draw-area': {} } as Record<string, object>,
    enter: vi.fn()
  };
}

// Rapid 3.0.0-pre.4 keeps a graph's own edits behind `localEntities()` (it has
// no `local`), and selects any data with one `select` mode, taking data IDs.
function fakePre4Context(entities: Entity[]) {
  const context = fakeContext(entities);
  const graph: Record<string, unknown> = context.graph;
  delete graph.local;
  graph.localEntities = () => new Map(context.local);
  context.modes = { 'browse': {}, 'select': {}, 'draw-area': {} };
  return context;
}

const node = (id: string, tags?: Record<string, string>): Entity => ({ id, type: 'node', ...(tags ? { tags } : {}) });
const way = (id: string, nodes: string[], tags?: Record<string, string>): Entity => ({ id, type: 'way', nodes, ...(tags ? { tags } : {}) });

// Street level L0 with a platform and an unleveled entrance; L1 below with a node.
const station = () => [
  way('a0', ['c1', 'c2', 'c3', 'c1'], { area: 'yes', level_id: 'L0', level_index: '0', level_name: 'Street' }),
  way('a1', ['d1', 'd2', 'd3', 'd1'], { area: 'yes', level_id: 'L1', level_index: '-1', level_name: 'Concourse' }),
  node('c1'), node('c2'), node('c3'), node('d1'), node('d2'), node('d3'),
  node('n1', { location_type: '0', level_id: 'L0', stop_name: 'Platform A' }),
  node('n2', { location_type: '3', level_id: 'L1' }),
  node('n3', { location_type: '2', stop_name: 'Main entrance' })
];

let newIds = 0;

beforeEach(() => {
  (globalThis as any).Rapid = {
    actionChangeTags: (id: string, tags: Record<string, string>) =>
      (graph: any) => graph.local.entities.set(id, { ...graph.hasEntity(id), tags }),
    actionAddEntity: (entity: Entity) => (graph: any) => graph.local.entities.set(entity.id, entity),
    actionMoveNode: (id: string, loc: [number, number]) => (graph: any) =>
      graph.local.entities.set(id, { ...graph.hasEntity(id), loc }),
    actionDeleteNode: (id: string) => (graph: any) => graph.local.entities.set(id, undefined),
    OsmNode: function (this: Entity, _context: unknown, props: { loc: [number, number] }) {
      Object.assign(this, { id: `n-${++newIds}`, type: 'node', loc: props.loc });
    },
    OsmWay: function (this: Entity, _context: unknown, props: { nodes: string[]; tags: Record<string, string> }) {
      Object.assign(this, { id: `w-${++newIds}`, type: 'way', nodes: props.nodes, tags: props.tags });
    }
  };
  newIds = 0;
});

afterEach(() => {
  delete (globalThis as any).Rapid;
});

describe('Rapid3LevelTools', () => {
  it('lists levels by index, stops grouped by level, and stops missing a level', () => {
    const tools = new Rapid3LevelTools(fakeContext(station()));

    expect(tools.levels.value.map(level => level.levelId)).toEqual(['L1', 'L0']);
    expect(tools.stopGroups.value.map(group => [group.level?.levelId, group.stops.map(stop => stop.label)])).toEqual([
      ['L1', ['Generic Node: n2']],
      ['L0', ['Platform: Platform A']],
      [undefined, ['Entrance: Main entrance']]
    ]);
    // n3 is an entrance, which may be left without a level (street level).
    expect(tools.unleveled.value).toEqual([]);
    // No stations in this data, so every level is in one unnamed group.
    expect(tools.levelGroups.value.map(group => [group.station, group.levels.map(level => level.levelId)]))
      .toEqual([[undefined, ['L1', 'L0']]]);
  });

  it('lists every stop, pathway and level outline with a fixme note, by label', () => {
    const [a0, ...rest] = station();
    const tools = new Rapid3LevelTools(fakeContext([
      { ...a0!, tags: { ...a0!.tags, fixme: 'check the outline' } },
      ...rest.map(entity => (entity.id === 'n1' ? { ...entity, tags: { ...entity.tags, FIXME: ' set stop_id ' } } : entity)),
      way('p1', ['n1', 'n2'], { pathway_mode: '2', is_bidirectional: '1', fixme: 'which way does it go?' }),
      node('n9', { location_type: '3', level_id: 'L1', fixme: '  ' })
    ]));

    expect(tools.fixmes.value).toEqual([
      { id: 'a0', label: 'Level: Street (L0)', note: 'check the outline', stationIds: [] },
      { id: 'n1', label: 'Platform: Platform A', note: 'set stop_id', stationIds: [] },
      { id: 'p1', label: 'Stairs: Platform A ↔ n2', note: 'which way does it go?', stationIds: [] }
    ]);
  });

  it('flags platforms and nodes without a level', () => {
    const tools = new Rapid3LevelTools(fakeContext([
      ...station(),
      node('n8', { location_type: '0', stop_name: 'Platform B' })
    ]));

    expect(tools.unleveled.value.map(stop => stop.label)).toEqual(['Platform: Platform B']);
  });

  it('hides other levels in the rendered scene and in hit tests while a level is shown', () => {
    const context = fakeContext(station());
    const { filters, gfx } = context.systems;
    const tools = new Rapid3LevelTools(context);
    const all = station();
    const shown = () => filters.filterScene(all, context.graph).map((entity: Entity) => entity.id);

    expect(shown()).toHaveLength(all.length);

    tools.showLevel('L0');
    expect(filters.emit).toHaveBeenCalledWith('filterchange');
    expect(gfx.immediateRedraw).toHaveBeenCalled();
    expect(shown()).toEqual(['a0', 'c1', 'c2', 'c3', 'n1', 'n3']);
    expect(filters.isHidden(context.graph.hasEntity('n2'), context.graph, 'point')).toBe(LEVEL_FILTER_ID);
    expect(filters.isHidden(context.graph.hasEntity('n1'), context.graph, 'point')).toBeNull();

    tools.showLevel(undefined);
    expect(shown()).toHaveLength(all.length);
  });

  it('keeps force-visible features (e.g. the selection) visible on other levels', () => {
    const context = fakeContext(station());
    const tools = new Rapid3LevelTools(context);
    context.systems.filters._forceVisible.add('n2');

    tools.showLevel('L0');

    expect(context.systems.filters.isHidden(context.graph.hasEntity('n2'), context.graph, 'point')).toBeNull();
  });

  it('sets the level on stops as one undoable edit', () => {
    const context = fakeContext(station());
    const tools = new Rapid3LevelTools(context);

    tools.assignLevel(['n3'], 'L0');
    tools.refresh();

    expect(context.systems.editor.perform).toHaveBeenCalledTimes(1);
    expect(context.systems.editor.commit).toHaveBeenCalledWith({ annotation: 'Set level L0', selectedIDs: ['n3'], selectionAfter: ['n3'] });
    expect(context.graph.hasEntity('n3')!.tags).toEqual({ location_type: '2', stop_name: 'Main entrance', level_id: 'L0' });
    expect(tools.unleveled.value).toEqual([]);
  });

  it('shows all levels again when the shown level disappears', () => {
    const context = fakeContext(station());
    const tools = new Rapid3LevelTools(context);
    tools.showLevel('L1');

    context.local.set('a1', undefined); // level area deleted
    context.local.set('n2', { ...context.graph.hasEntity('n2')!, tags: { location_type: '3' } });
    tools.refresh();

    expect(tools.currentLevelId.value).toBeUndefined();
  });

  it('starts drawing a new level one index above the highest, with a generated level_id', () => {
    const context = fakeContext(station());
    const drawMode = { defaultTags: { area: 'yes' } };
    context.enter.mockReturnValue(drawMode);
    const tools = new Rapid3LevelTools(context);
    tools.showLevel('L0');

    tools.drawLevel();

    expect(context.enter).toHaveBeenCalledWith('draw-area');
    // Index 1 is next; "L1" is already taken (by the -1 level), so it gets a suffix.
    expect(drawMode.defaultTags).toEqual({ area: 'yes', level_id: 'L1-2', level_index: '1' });
    // A brand-new level isn't in the list yet, so show everything while drawing it.
    expect(tools.currentLevelId.value).toBeUndefined();
  });

  it('starts the first level at index 0 as L0', () => {
    const context = fakeContext([node('n1', { stop_name: 'A' })]);
    const drawMode = { defaultTags: {} };
    context.enter.mockReturnValue(drawMode);

    new Rapid3LevelTools(context).drawLevel();

    expect(drawMode.defaultTags).toEqual({ area: 'yes', level_id: 'L0', level_index: '0' });
  });

  it('outlines an existing level that only stops use, keeping its level_id', () => {
    const context = fakeContext([...station(), node('n9', { level_id: 'ROOF', stop_name: 'Roof' })]);
    const drawMode = { defaultTags: {} };
    context.enter.mockReturnValue(drawMode);
    const tools = new Rapid3LevelTools(context);
    const roof = tools.levels.value.find(level => level.levelId === 'ROOF')!;
    expect(roof.areaIds).toEqual([]);

    tools.drawLevel(roof);

    expect(drawMode.defaultTags).toEqual({ area: 'yes', level_id: 'ROOF', level_index: '1' });
    expect(tools.currentLevelId.value).toBe('ROOF');
  });

  it('fills a generated level_id on a level area missing one', () => {
    const context = fakeContext([
      ...station(),
      way('a2', ['e1', 'e2', 'e3', 'e1'], { area: 'yes', level_index: '-1', level_name: 'Lower' })
    ]);
    const tools = new Rapid3LevelTools(context);
    expect(tools.levelAreasMissingId.value.map(area => area.id)).toEqual(['a2']);

    expect(tools.fillLevelId('a2')).toBe('L-1');
    tools.refresh();

    expect(context.graph.hasEntity('a2')!.tags!.level_id).toBe('L-1');
    expect(context.systems.editor.commit).toHaveBeenCalledWith({ annotation: 'Set level_id L-1', selectedIDs: ['a2'], selectionAfter: ['a2'] });
    expect(tools.levelAreasMissingId.value).toEqual([]);
    expect(tools.fillLevelId('a2')).toBeUndefined(); // already has one
  });

  it('names a filled level_id after the stations with stops inside the outline', () => {
    const at = (entity: Entity, loc: [number, number]): Entity => ({ ...entity, loc });
    const context = fakeContext([
      at(node('s1', { location_type: '1', stop_id: 'STN_J02', stop_name: 'Van Dorn' }), [0, 0]),
      at(node('n1', { location_type: '3', parent_station: 'STN_J02' }), [0.0005, 0.0005]),
      at(node('s2', { location_type: '1', stop_id: 'STN_K01', stop_name: 'Far' }), [5, 5]),
      way('a2', ['c1', 'c2', 'c3', 'c1'], { area: 'yes', level_index: '-1' }),
      at(node('c1'), [-0.001, -0.001]), at(node('c2'), [0.001, -0.001]), at(node('c3'), [0.001, 0.001])
    ]);
    const tools = new Rapid3LevelTools(context);

    expect(tools.fillLevelId('a2')).toBe('J02_L-1');
  });

  it('renumbers level_index on every outline of each moved level, as one edit', () => {
    const context = fakeContext([
      ...station(),
      way('a0b', ['f1', 'f2', 'f3', 'f1'], { area: 'yes', level_id: 'L0', level_index: '0' }), // 2nd outline of L0
      way('a2', ['e1', 'e2', 'e3', 'e1'], { area: 'yes', level_id: 'UP', level_index: '1' }),
      node('n9', { level_id: 'ROOF', stop_name: 'Roof' }) // no outline: can't be reordered
    ]);
    const tools = new Rapid3LevelTools(context);

    // Move UP from the top to below the concourse; street stays 0.
    tools.reorderLevels(['UP', 'L1', 'L0', 'ROOF']);

    const index = (id: string) => context.graph.hasEntity(id)!.tags!.level_index;
    expect([index('a0'), index('a0b'), index('a1'), index('a2')]).toEqual(['0', '0', '-1', '-2']);
    expect(context.systems.editor.perform).toHaveBeenCalledTimes(1);
    expect(context.systems.editor.perform.mock.calls[0]).toHaveLength(1); // only UP changed
    expect(context.systems.editor.commit).toHaveBeenCalledWith({ annotation: 'Reordered levels', selectedIDs: [], selectionAfter: [] });
    expect(tools.levels.value.map(level => [level.levelId, level.index])).toEqual([
      ['UP', -2], ['L1', -1], ['L0', 0], ['ROOF', undefined]
    ]);
  });

  it('flags level outlines that are very large, labeled by name and level_id', () => {
    const at = (entity: Entity, loc: [number, number]): Entity => ({ ...entity, loc });
    const tools = new Rapid3LevelTools(fakeContext([
      way('a0', ['c1', 'c2', 'c3', 'c1'], { area: 'yes', level_id: 'L0', level_index: '0', level_name: 'Street' }),
      way('a1', ['d1', 'd2', 'd3', 'd1'], { area: 'yes', level_id: 'L1', level_index: '-1' }),
      at(node('c1'), [0, 0]), at(node('c2'), [0.02, 0]), at(node('c3'), [0.02, 0.001]), // ~2.2 km
      at(node('d1'), [0, 0]), at(node('d2'), [0.001, 0]), at(node('d3'), [0.001, 0.001]) // ~111 m
    ]));

    expect(tools.largeLevelAreas.value.map(({ id, label, levelId, meters }) => [id, label, levelId, Math.round(meters)]))
      .toEqual([['a0', 'Street (L0)', 'L0', 2226]]);
  });

  it('flags stops far from the rest of their level', () => {
    const at = (entity: Entity, loc: [number, number]): Entity => ({ ...entity, loc });
    const tools = new Rapid3LevelTools(fakeContext([
      at(node('n1', { location_type: '3', level_id: 'L0' }), [0, 0]),
      at(node('n2', { location_type: '3', level_id: 'L0' }), [0.0005, 0]),
      at(node('n3', { location_type: '3', level_id: 'L0' }), [0, 0.0005]),
      at(node('n4', { location_type: '2', level_id: 'L0', stop_name: 'Far entrance' }), [0.02, 0])
    ]));

    expect(tools.farStops.value.map(({ id, label, levelId, meters }) => [id, label, levelId, Math.round(meters)]))
      .toEqual([['n4', 'Entrance: Far entrance', 'L0', 2199]]);
  });

  describe('refitting a level outline', () => {
    const at = (entity: Entity, loc: [number, number]): Entity => ({ ...entity, loc });
    // An outline way, with the update() a Rapid OsmWay has.
    const outline = (id: string, nodes: string[], tags: Record<string, string>) =>
      ({ ...way(id, nodes, tags), update(props: Partial<Entity>) {
        return { ...this, ...props };
      } });
    // Two stops on L0 near the origin (~111 m apart east-west).
    const stops = () => [
      at(node('n1', { location_type: '3', level_id: 'L0' }), [0, 0]),
      at(node('n2', { location_type: '3', level_id: 'L0' }), [0.001, 0]),
      at(node('n9', { location_type: '3', level_id: 'L1' }), [5, 5]) // another level: ignored
    ];
    const locOf = (context: ReturnType<typeof fakeContext>, id: string) => context.graph.hasEntity(id)!.loc!;

    it('moves a four-corner outline\'s corners onto a box around its level\'s stops', () => {
      // Stretched ~2 km east by a stop that has since been fixed.
      const context = fakeContext([
        ...stops(),
        outline('a0', ['c1', 'c2', 'c3', 'c4', 'c1'], { area: 'yes', level_id: 'L0', level_index: '0' }),
        at(node('c1'), [0, 0]), at(node('c2'), [0.02, 0]), at(node('c3'), [0.02, 0.001]), at(node('c4'), [0, 0.001])
      ]);
      const tools = new Rapid3LevelTools(context);
      expect(tools.largeLevelAreas.value.map(area => area.id)).toEqual(['a0']);

      expect(tools.refitLevelArea('a0')).toBe(true);
      const lons = ['c1', 'c2', 'c3', 'c4'].map(id => locOf(context, id)[0]);
      expect(Math.min(...lons)).toBeLessThan(0); // padded past the stops...
      expect(Math.max(...lons)).toBeGreaterThan(0.001);
      expect(Math.max(...lons)).toBeLessThan(0.002); // ...but no longer stretched
      expect(context.graph.hasEntity('a0')!.nodes).toEqual(['c1', 'c2', 'c3', 'c4', 'c1']); // same corners
      expect(context.systems.editor.perform).toHaveBeenCalledTimes(1);
      expect(context.systems.editor.commit).toHaveBeenCalledWith({
        annotation: 'Refit level L0\'s outline to its stops',
        selectedIDs: ['a0'],
        selectionAfter: ['a0']
      });
      expect(tools.largeLevelAreas.value).toEqual([]); // the warning clears
    });

    it('gives a four-corner outline new corners instead of moving a stop or another way\'s node', () => {
      const context = fakeContext([
        ...stops(),
        outline('a0', ['c1', 'c2', 'c3', 'c4', 'c1'], { area: 'yes', level_id: 'L0', level_index: '0' }),
        way('w9', ['c2', 'x1']), // c2 is shared with another way
        at(node('c1', { location_type: '3', level_id: 'L0' }), [0, 0]), // c1 is a stop
        at(node('c2'), [0.02, 0]), at(node('c3'), [0.02, 0.001]), at(node('c4'), [0, 0.001]), at(node('x1'), [0, 0.01])
      ]);
      const tools = new Rapid3LevelTools(context);

      expect(tools.refitLevelArea('a0')).toBe(true);
      expect(context.graph.hasEntity('a0')!.nodes!.slice(0, 4).every(id => id.startsWith('n-'))).toBe(true);
      expect(locOf(context, 'c1')).toEqual([0, 0]); // the stop didn't move
      expect(locOf(context, 'c2')).toEqual([0.02, 0]); // nor did w9
      expect(context.graph.hasEntity('c3')).toBeUndefined(); // unused corners are deleted
    });

    it('gives a reshaped outline four new corners, deleting old ones nothing else uses', () => {
      const context = fakeContext([
        ...stops(),
        outline('a0', ['c1', 'c2', 'c3', 'c4', 'c5', 'c1'], { area: 'yes', level_id: 'L0', level_index: '0' }),
        way('w9', ['c5', 'x1']), // c5 is shared with another way: kept
        at(node('c1'), [0, 0]), at(node('c2'), [0.02, 0]), at(node('c3'), [0.02, 0.001]),
        at(node('c4'), [0.01, 0.002]), at(node('c5'), [0, 0.001]), at(node('x1'), [0, 0.01])
      ]);
      const tools = new Rapid3LevelTools(context);

      expect(tools.refitLevelArea('a0')).toBe(true);
      const nodes = context.graph.hasEntity('a0')!.nodes!;
      expect(nodes).toHaveLength(5);
      expect(nodes[0]).toBe(nodes[4]); // still closed
      expect(nodes.every(id => id.startsWith('n-'))).toBe(true); // new corners
      expect(['c1', 'c2', 'c3', 'c4'].map(id => context.graph.hasEntity(id))).toEqual([undefined, undefined, undefined, undefined]);
      expect(context.graph.hasEntity('c5')).toBeDefined();
      expect(context.systems.editor.perform).toHaveBeenCalledTimes(1);
    });

    it('keeps flagging a stretched outline after its stray stop is fixed, until it\'s refit', () => {
      const context = fakeContext([
        ...stops(),
        at(node('far', { location_type: '2', level_id: 'L0' }), [0.02, 0]), // ~2 km away
        at(node('n3', { location_type: '3', level_id: 'L0' }), [0, 0.0005]),
        outline('a0', ['c1', 'c2', 'c3', 'c4', 'c1'], { area: 'yes', level_id: 'L0', level_index: '0' }),
        at(node('c1'), [0, 0]), at(node('c2'), [0.02, 0]), at(node('c3'), [0.02, 0.001]), at(node('c4'), [0, 0.001])
      ]);
      const tools = new Rapid3LevelTools(context);
      expect(tools.farStops.value.map(stop => stop.id)).toEqual(['far']);

      // The stray stop was on the wrong level.
      context.local.set('far', { ...context.graph.hasEntity('far')!, tags: { location_type: '2', level_id: 'L1' } });
      tools.refresh();
      expect(tools.farStops.value).toEqual([]);
      const [large] = tools.largeLevelAreas.value;
      expect([large!.id, large!.oversized, Math.round(large!.stopsMeters!)]).toEqual(['a0', true, 131]);

      tools.refitLevelArea('a0');
      expect(tools.largeLevelAreas.value).toEqual([]);
    });

    describe('automatically, as stops change level', () => {
      // L0: two stops near the origin, but its box outline is stretched ~2 km
      // east to a stop that's really on L1. L1's box sits ~2 km east.
      function stretched(extra: Entity[] = []) {
        const context = fakeContext([
          ...stops(),
          at(node('far', { location_type: '2', level_id: 'L0' }), [0.02, 0]),
          outline('a0', ['c1', 'c2', 'c3', 'c4', 'c1'], { area: 'yes', level_id: 'L0', level_index: '0' }),
          at(node('c1'), [0, 0]), at(node('c2'), [0.02, 0]), at(node('c3'), [0.02, 0.001]), at(node('c4'), [0, 0.001]),
          outline('a1', ['d1', 'd2', 'd3', 'd4', 'd1'], { area: 'yes', level_id: 'L1', level_index: '-1' }),
          at(node('d1'), [5, 5]), at(node('d2'), [5.001, 5]), at(node('d3'), [5.001, 5.001]), at(node('d4'), [5, 5.001]),
          ...extra
        ]);
        return { context, tools: new Rapid3LevelTools(context) };
      }
      /** Changes a stop's tags as an edit, firing 'stablechange' with its difference. */
      function retag(context: ReturnType<typeof fakeContext>, id: string, tags: Record<string, string>) {
        const base = context.graph.hasEntity(id)!;
        const head = { ...base, tags };
        context.local.set(id, head);
        context.systems.editor.emit('stablechange', { changes: new Map([[id, { base, head }]]) });
      }
      const lons = (context: ReturnType<typeof fakeContext>, ids: string[]) => ids.map(id => locOf(context, id)[0]);

      it('refits the old and new levels\' box outlines, folded into the same edit', async () => {
        const { context, tools } = stretched();
        expect(tools.largeLevelAreas.value.map(area => area.id)).toContain('a0');

        retag(context, 'far', { location_type: '2', level_id: 'L1' });
        await Promise.resolve();

        // L0 shrinks back around its own two stops...
        expect(Math.max(...lons(context, ['c1', 'c2', 'c3', 'c4']))).toBeLessThan(0.002);
        // ...and L1 now reaches the stop that moved to it (its only stop).
        expect(Math.min(...lons(context, ['d1', 'd2', 'd3', 'd4']))).toBeLessThan(0.02);
        expect(Math.max(...lons(context, ['d1', 'd2', 'd3', 'd4']))).toBeGreaterThan(0.02);
        expect(context.systems.editor.perform).toHaveBeenCalledTimes(1);
        expect(context.systems.editor.commitAppend).toHaveBeenCalledWith({ annotation: 'Changed tags', selectedIDs: [], selectionAfter: [] });
        expect(context.systems.editor.commit).not.toHaveBeenCalled();
        expect(tools.largeLevelAreas.value.map(area => area.id)).not.toContain('a0');
      });

      it('doesn\'t refit on undo or redo', async () => {
        const { context } = stretched();
        retag(context, 'far', { location_type: '2', level_id: 'L1' });
        context.systems.editor.emit('historyjump', 1, 0); // fired right after, as undo does
        await Promise.resolve();
        expect(context.systems.editor.perform).not.toHaveBeenCalled();
      });

      it('leaves hand-shaped outlines, levels with two outlines, and edits that don\'t move stops between levels', async () => {
        const shaped = stretched([
          outline('a2', ['g1', 'g2', 'g3', 'g4', 'g5', 'g1'], { area: 'yes', level_id: 'L2', level_index: '2' }),
          at(node('g1'), [0, 0]), at(node('g2'), [1, 0]), at(node('g3'), [1, 1]), at(node('g4'), [0.5, 1.5]), at(node('g5'), [0, 1]),
          at(node('n5', { location_type: '3', level_id: 'L2' }), [0.5, 0.5])
        ]);
        retag(shaped.context, 'n5', { location_type: '3', level_id: 'L2', stop_name: 'Renamed' }); // same level
        await Promise.resolve();
        expect(shaped.context.systems.editor.perform).not.toHaveBeenCalled();
        retag(shaped.context, 'n1', { location_type: '3', level_id: 'L2' }); // L0 -> L2 (hand-shaped)
        await Promise.resolve();
        expect(shaped.context.graph.hasEntity('a2')!.nodes).toEqual(['g1', 'g2', 'g3', 'g4', 'g5', 'g1']);
        expect(locOf(shaped.context, 'g4')).toEqual([0.5, 1.5]);

        const doubled = stretched([
          outline('a9', ['h1', 'h2', 'h3', 'h4', 'h1'], { area: 'yes', level_id: 'L0', level_index: '0' }),
          at(node('h1'), [0, 0]), at(node('h2'), [0.03, 0]), at(node('h3'), [0.03, 0.001]), at(node('h4'), [0, 0.001])
        ]);
        retag(doubled.context, 'far', { location_type: '2', level_id: 'L1' }); // L0 has two outlines
        await Promise.resolve();
        expect(doubled.context.graph.hasEntity('h2')!.loc).toEqual([0.03, 0]); // untouched
        expect(locOf(doubled.context, 'c2')).toEqual([0.02, 0]);
      });

      it('gives a level the edit put stops on an outline if it has none, in the same edit', async () => {
        const { context, tools } = stretched();
        retag(context, 'far', { location_type: '2', level_id: 'L3' });
        await Promise.resolve();

        const l3 = graphEntities(context.graph).filter(e => e.type === 'way' && e.tags?.level_id === 'L3');
        expect(l3).toHaveLength(1);
        expect(l3[0]!.tags).toEqual({ area: 'yes', level_id: 'L3', level_index: '1' }); // above the highest
        expect(context.systems.editor.perform).toHaveBeenCalledTimes(1); // with L0's refit
        expect(context.systems.editor.commitAppend).toHaveBeenCalledTimes(1);
        expect(tools.levels.value.find(level => level.levelId === 'L3')!.areaIds).toHaveLength(1);
      });
    });

    it('outlines every level that has stops but no outline, as one edit', () => {
      const context = fakeContext([
        ...stops(), // L0 (two stops) and L1 (one), neither outlined
        node('n8', { location_type: '3', level_id: 'L8' }), // no location: can't be boxed
        outline('a5', ['c1', 'c2', 'c3', 'c1'], { area: 'yes', level_id: 'L5', level_index: '4' }),
        at(node('c1'), [3, 3]), at(node('c2'), [3.001, 3]), at(node('c3'), [3.001, 3.001]),
        at(node('n5', { location_type: '3', level_id: 'L5' }), [3, 3])
      ]);
      const tools = new Rapid3LevelTools(context);

      expect(tools.outlineMissingLevels()).toBe(2);
      const outlined = graphEntities(context.graph).filter(e => e.type === 'way' && e.id.startsWith('w-'));
      expect(outlined.map(way => [way.tags!.level_id, way.tags!.level_index]).sort()).toEqual([['L0', '5'], ['L1', '6']]);
      expect(context.systems.editor.commit).toHaveBeenCalledWith({ annotation: 'Outlined 2 levels', selectedIDs: [], selectionAfter: [] });

      // Nothing left to do: no edit.
      expect(tools.outlineMissingLevels()).toBe(0);
      expect(context.systems.editor.commit).toHaveBeenCalledTimes(1);
    });

    describe('when settled', () => {
      function settledTools(editorProps: object = {}) {
        const context = fakeContext(stops()); // L0 and L1, neither outlined
        Object.assign(context.systems.editor, editorProps);
        const tools = new Rapid3LevelTools(context);
        tools.workspaceLoad.value = 'loaded';
        return { context, tools };
      }

      it('outlines once the whole workspace has loaded', () => {
        const { tools } = settledTools();
        tools.workspaceLoad.value = 'loading';
        expect(tools.outlineMissingLevelsWhenSettled()).toBe(0);

        tools.workspaceLoad.value = 'loaded';
        expect(tools.outlineMissingLevelsWhenSettled()).toBe(2);
      });

      it('waits while Rapid offers a restore, then outlines when it is dismissed', () => {
        const editorProps = {
          canRestoreBackup: true,
          dismissRestore() {
            this.canRestoreBackup = false;
          }
        };
        const { context, tools } = settledTools(editorProps);
        expect(tools.outlineMissingLevelsWhenSettled()).toBe(0);
        expect(context.systems.editor.commit).not.toHaveBeenCalled();

        (context.systems.editor as any).dismissRestore();
        expect(context.systems.editor.commit).toHaveBeenCalledTimes(1);
      });

      it('waits for a restore to finish, including when it fails', async () => {
        let finish!: () => void;
        const restoreSessionAsync = vi.fn(() => new Promise<void>((resolve) => {
          finish = resolve;
        }));
        const { context, tools } = settledTools({ restoreSessionAsync });
        const editor = context.systems.editor as any;

        const restoring = editor.restoreSessionAsync('s1');
        expect(restoreSessionAsync).toHaveBeenCalledWith('s1');
        expect(tools.outlineMissingLevelsWhenSettled()).toBe(0);

        finish();
        await restoring;
        expect(editor.commit).toHaveBeenCalledTimes(1);

        restoreSessionAsync.mockRejectedValueOnce(new Error('bad backup'));
        await expect(editor.restoreSessionAsync('s2')).rejects.toThrow('bad backup');
        expect(tools.outlineMissingLevelsWhenSettled()).toBe(0); // nothing left, but no longer waiting
      });
    });

    it('changes nothing for an outline without a level_id, or a level with no located stops', () => {
      const context = fakeContext([
        ...stops(),
        outline('a7', ['c1', 'c2', 'c3', 'c1'], { area: 'yes', level_index: '0' }),
        outline('a8', ['c1', 'c2', 'c3', 'c1'], { area: 'yes', level_id: 'EMPTY', level_index: '1' }),
        at(node('c1'), [0, 0]), at(node('c2'), [1, 0]), at(node('c3'), [1, 1])
      ]);
      const tools = new Rapid3LevelTools(context);

      expect(tools.refitLevelArea('a7')).toBe(false);
      expect(tools.refitLevelArea('a8')).toBe(false);
      expect(tools.refitLevelArea('missing')).toBe(false);
      expect(context.systems.editor.perform).not.toHaveBeenCalled();
    });
  });

  it('labels pathways by type and end stops, "→" for one-way, and groups ends with no level under ""', () => {
    const tools = new Rapid3LevelTools(fakeContext([
      node('a', { location_type: '2', stop_name: 'Main' }),
      node('b', { location_type: '3', stop_id: 'NODE_1', level_id: 'L1' }),
      way('p1', ['a', 'b'], { pathway_mode: '7', is_bidirectional: '0' })
    ]));
    expect(tools.levelPathways.value.get('')!.map(pathway => pathway.label)).toEqual(['Exit Gate: Main → NODE_1']);
    expect(tools.levelPathways.value.get('L1')!.map(pathway => pathway.id)).toEqual(['p1']);
  });

  it('groups a pathway with no stops at its ends under ""', () => {
    const tools = new Rapid3LevelTools(fakeContext([
      node('a'),
      node('b'),
      way('p1', ['a', 'b'], { pathway_mode: '1' })
    ]));
    expect(tools.levelPathways.value.get('')!.map(pathway => pathway.id)).toEqual(['p1']);
  });

  it('counts the pathways touching each level, with their stations', () => {
    const tools = new Rapid3LevelTools(fakeContext([
      node('s1', { location_type: '1', stop_id: 'CENTRAL' }),
      node('a', { location_type: '2', parent_station: 'CENTRAL', level_id: 'L0' }),
      node('b', { location_type: '3', parent_station: 'CENTRAL', level_id: 'L1' }),
      node('c', { location_type: '3', level_id: 'L1' }), // in no station
      node('bend'),
      way('p1', ['a', 'bend', 'b'], { pathway_mode: '2' }), // stairs between L0 and L1: counts on both
      way('p2', ['b', 'c'], { pathway_mode: '1' }),
      way('p3', ['c', 'bend'], { pathway_mode: '1' })
    ]));
    const counted = Object.fromEntries([...tools.levelPathways.value].map(([levelId, pathways]) =>
      [levelId, pathways.map(pathway => `${pathway.id}:${pathway.stationIds.join(',')}`)]));
    expect(counted).toEqual({ L0: ['p1:CENTRAL'], L1: ['p1:CENTRAL', 'p2:CENTRAL', 'p3:'] });
    // Labeled by type and end stops; one-way pathways get "→".
    expect(tools.levelPathways.value.get('L1')!.map(pathway => pathway.label)).toEqual(['Stairs: a ↔ b', 'Walkway: b ↔ c', 'Walkway: c ↔ bend']);
  });

  it('renumbers levels 0, 1, 2... in the given order, every outline of each, as one edit', () => {
    const context = fakeContext([
      way('a1', ['d1', 'd2', 'd3', 'd1'], { area: 'yes', level_id: 'N12_L1', level_index: '272' }),
      way('a2', ['d1', 'd2', 'd3', 'd1'], { area: 'yes', level_id: 'N12_L0', level_index: '274' }),
      way('a3', ['d1', 'd2', 'd3', 'd1'], { area: 'yes', level_id: 'N12_L0', level_index: '274' }), // a second outline
      way('a4', ['d1', 'd2', 'd3', 'd1'], { area: 'yes', level_id: 'N12_L2', level_index: '2' }) // already right
    ]);
    const tools = new Rapid3LevelTools(context);

    tools.renumberLevels(['N12_L0', 'N12_L1', 'N12_L2']);

    const index = (id: string) => context.graph.hasEntity(id)!.tags!.level_index;
    expect(['a1', 'a2', 'a3', 'a4'].map(index)).toEqual(['1', '0', '0', '2']);
    expect(context.systems.editor.perform).toHaveBeenCalledTimes(1);
    expect(context.systems.editor.perform.mock.calls[0]).toHaveLength(3); // a4 unchanged
    expect(context.systems.editor.commit).toHaveBeenCalledWith({ annotation: 'Renumbered levels', selectedIDs: [], selectionAfter: [] });
  });

  it('renumbers around street level, keeping below-ground levels negative', () => {
    const context = fakeContext([
      way('a1', ['d1', 'd2', 'd3', 'd1'], { area: 'yes', level_id: 'B_L0', level_index: '0' }),
      way('a2', ['d1', 'd2', 'd3', 'd1'], { area: 'yes', level_id: 'B_L1', level_index: '0' }), // shares 0
      way('a3', ['d1', 'd2', 'd3', 'd1'], { area: 'yes', level_id: 'B_L2', level_index: '-1' })
    ]);
    const tools = new Rapid3LevelTools(context);

    tools.renumberLevels(['B_L2', 'B_L0', 'B_L1']);

    const index = (id: string) => context.graph.hasEntity(id)!.tags!.level_index;
    expect(['a3', 'a1', 'a2'].map(index)).toEqual(['-1', '0', '1']);
  });

  it('makes no edit when the order is unchanged', () => {
    const context = fakeContext(station());
    const tools = new Rapid3LevelTools(context);

    tools.reorderLevels(['L1', 'L0']);

    expect(context.systems.editor.perform).not.toHaveBeenCalled();
    expect(context.systems.editor.commit).not.toHaveBeenCalled();
  });

  describe('station highlight', () => {
    // Fake Pixi objects: Graphics records the boxes drawn since its last
    // clear(); Text and Container hold just what the highlight sets.
    class FakeGraphics {
      label = '';
      eventMode = '';
      parent: unknown;
      boxes: { x: number; y: number; w: number; h: number; fill?: unknown }[] = [];
      clear() {
        this.boxes = [];
        return this;
      }

      rect(x: number, y: number, w: number, h: number) {
        this.boxes.push({ x, y, w, h });
        return this;
      }

      fill(style: unknown) {
        this.boxes.at(-1)!.fill = style;
        return this;
      }
    }
    class FakeText {
      text: string;
      style: unknown;
      eventMode = '';
      destroyed = false;
      onRender?: () => void;
      scale = { x: 1, set(value: number) {
        this.x = value;
      } };

      position = { x: 0, y: 0, set(x: number, y: number) {
        this.x = x;
        this.y = y;
      } };

      constructor({ text, style }: { text: string; style: unknown }) {
        this.text = text;
        this.style = style;
      }

      destroy() {
        this.destroyed = true;
      }
    }
    class FakeContainer {
      label = '';
      eventMode = '';
      parent: unknown;
      children: FakeText[] = [];
      addChild(child: FakeText) {
        this.children.push(child);
      }

      removeChildren() {
        return this.children.splice(0);
      }
    }

    function contextWithScene(selected: string[] = []) {
      const at = (entity: Entity, loc: [number, number]): Entity => ({ ...entity, loc });
      const context = fakeContext([
        at(node('s1', { location_type: '1', stop_id: 'CENTRAL', stop_name: 'Central' }), [0, 0]),
        at(node('e1', { location_type: '2', parent_station: 'CENTRAL', level_id: 'L0' }), [0.001, 0.001]),
        at(node('s2', { location_type: '1', stop_id: 'ANNEX', stop_name: 'Annex' }), [1, 1])
      ]);
      const group = {
        children: [] as unknown[],
        addChild(child: { parent?: unknown }) {
          child.parent = this;
          this.children.push(child);
        },
        addChildAt(child: { parent?: unknown }, index: number) {
          child.parent = this;
          this.children.splice(index, 0, child);
        },
        getChildIndex(child: unknown) {
          return this.children.indexOf(child);
        }
      };
      const origin = { scale: { x: 1 } };
      Object.assign(context.systems.gfx, {
        scene: { groups: new Map([['debug-under', group]]) },
        origin,
        deferredRedraw: vi.fn()
      });
      const modeListeners: (() => void)[] = [];
      Object.assign(context, {
        on: (event: string, fn: () => void) => {
          if (event === 'modechange') modeListeners.push(fn);
        },
        selectedIDs: () => selected
      });
      return {
        context,
        origin,
        boxes: () => group.children[0] as FakeGraphics,
        labels: () => (group.children[1] as FakeContainer).children,
        group,
        changeMode: () => modeListeners.forEach(fn => fn())
      };
    }

    beforeEach(() => {
      (globalThis as any).PIXI = { Graphics: FakeGraphics, Container: FakeContainer, Text: FakeText };
      // Identity-ish projection: world x = lon, world y = -lat (north is up).
      (globalThis as any).Rapid.sdk = { projWgs84ToWorld: ([lon, lat]: [number, number]) => [lon, -lat] };
    });
    afterEach(() => {
      delete (globalThis as any).PIXI;
    });

    it('draws a translucent black box around the shown station\'s point and stops, under the data', () => {
      const { context, group, boxes } = contextWithScene();
      const tools = new Rapid3LevelTools(context);
      expect(boxes().boxes).toEqual([]); // nothing shown yet

      tools.showView({ kind: 'stationNoLevel', stationId: 'CENTRAL' });
      expect(group.children).toHaveLength(2); // the boxes, and their labels
      expect(boxes().eventMode).toBe('none'); // doesn't block clicks on the map
      const [box] = boxes().boxes;
      expect(box!.fill).toEqual({ color: 0x000000, alpha: 0.5 });
      // Covers lon 0..0.001 and lat 0..0.001, padded on every side.
      expect(box!.x).toBeLessThan(0);
      expect(box!.x + box!.w).toBeGreaterThan(0.001);
      expect(box!.y).toBeLessThan(-0.001);
      expect(box!.y + box!.h).toBeGreaterThan(0);
      expect(box!.w).toBeLessThan(0.002); // not the far-away Annex

      // A level within the station highlights it too; showing everything clears it.
      tools.showView({ kind: 'level', levelId: 'L0' });
      expect(boxes().boxes).toHaveLength(1);
      tools.showView(undefined);
      expect(boxes().boxes).toEqual([]);
    });

    it('labels each box with its station in its top-left corner, the same size at any zoom', () => {
      const { context, origin, boxes, labels } = contextWithScene();
      const tools = new Rapid3LevelTools(context);
      tools.showView({ kind: 'stationNoLevel', stationId: 'CENTRAL' });

      const [label] = labels();
      expect(labels()).toHaveLength(1);
      expect(label!.text).toBe('Extent of Station Central');
      // Rapid's label look, inverted: white text outlined in black.
      expect(label!.style).toMatchObject({
        fill: { color: 0xffffff },
        fontSize: 12,
        stroke: { color: 0x000000, width: 3, join: 'round' }
      });
      expect(label!.eventMode).toBe('none');
      const [box] = boxes().boxes;
      expect(label!.position).toMatchObject({ x: box!.x + STATION_HIGHLIGHT.labelInsetPx, y: box!.y + STATION_HIGHLIGHT.labelInsetPx });

      // Zoomed in 4x: the label shrinks by 4x in world units, so it looks the same.
      origin.scale.x = 4;
      label!.onRender!();
      expect(label!.scale.x).toBe(0.25);
      expect(label!.position.x).toBeCloseTo(box!.x + 1);

      // Redrawing replaces the old labels.
      tools.showView(undefined);
      expect(label!.destroyed).toBe(true);
      expect(labels()).toEqual([]);
    });

    it('highlights a station selected in the editor', () => {
      const selected: string[] = [];
      const { context, boxes, changeMode } = contextWithScene(selected);
      new Rapid3LevelTools(context);

      selected.push('s2');
      changeMode();
      const [box] = boxes().boxes;
      expect(box!.x).toBeLessThan(1);
      expect(box!.x + box!.w).toBeGreaterThan(1);
    });

    it('draws nothing when Rapid doesn\'t expose Pixi', () => {
      delete (globalThis as any).PIXI;
      const { context, group } = contextWithScene();
      const tools = new Rapid3LevelTools(context);
      tools.showView({ kind: 'stationNoLevel', stationId: 'CENTRAL' });
      expect(group.children).toEqual([]);
    });
  });

  it('highlights features through Rapid\'s utilHighlightEntities', () => {
    const context = fakeContext(station());
    const tools = new Rapid3LevelTools(context);
    const highlight = vi.fn();
    (globalThis as any).Rapid.utilHighlightEntities = highlight;

    tools.highlight(['n1', 'w1'], true);
    tools.highlight([], false); // nothing to do
    expect(highlight.mock.calls).toEqual([[context, ['n1', 'w1'], true]]);
  });

  it('zooms to a station, or to its features with no level', () => {
    const context = fakeContext([
      node('s1', { location_type: '1', stop_id: 'CENTRAL', stop_name: 'Central' }),
      node('e1', { location_type: '2', parent_station: 'CENTRAL' }),
      node('n1', { location_type: '3', parent_station: 'CENTRAL', level_id: 'L1' }),
      node('s2', { location_type: '1', stop_id: 'ANNEX' }),
      node('e2', { location_type: '2', parent_station: 'ANNEX' })
    ]);
    const tools = new Rapid3LevelTools(context);
    const fit = context.systems.map.fitEntitiesEase;
    const fitted = () => fit.mock.lastCall![0].map((entity: Entity) => entity.id).sort();

    tools.zoomToStation('CENTRAL');
    expect(fitted()).toEqual(['e1', 'n1', 's1']);
    tools.zoomToStation('CENTRAL', { noLevel: true });
    expect(fitted()).toEqual(['e1', 's1']);

    fit.mockClear();
    tools.zoomToStation('NOWHERE');
    expect(fit).not.toHaveBeenCalled();
  });

  describe('station views', () => {
    const withStation = () => [
      ...station(),
      node('s1', { location_type: '1', stop_id: 'CENTRAL', stop_name: 'Central' }),
      node('e1', { location_type: '2', parent_station: 'CENTRAL' })
    ];

    it('filters the map to one station\'s features with no level', () => {
      const context = fakeContext(withStation());
      const tools = new Rapid3LevelTools(context);
      const all = withStation();

      tools.showView({ kind: 'stationNoLevel', stationId: 'CENTRAL' });

      expect(tools.currentLevelId.value).toBeUndefined();
      expect(context.systems.filters.filterScene(all, context.graph).map((entity: Entity) => entity.id))
        .toEqual(['s1', 'e1']);
    });

    it('lists the station with its (empty) level list after the no-station group', () => {
      const tools = new Rapid3LevelTools(fakeContext(withStation()));

      expect(tools.levelGroups.value.map(group => group.station?.name)).toEqual([undefined, 'Central']);
    });

    it('follows the view for the current level', () => {
      const tools = new Rapid3LevelTools(fakeContext(withStation()));

      tools.showLevel('L0');
      expect(tools.view.value).toEqual({ kind: 'level', levelId: 'L0' });
      expect(tools.currentLevelId.value).toBe('L0');

      tools.showView({ kind: 'noStation' });
      expect(tools.currentLevelId.value).toBeUndefined();
    });

    it('shows everything again when the viewed station disappears', () => {
      const context = fakeContext(withStation());
      const tools = new Rapid3LevelTools(context);
      tools.showView({ kind: 'stationNoLevel', stationId: 'CENTRAL' });

      context.local.set('s1', undefined); // station deleted
      tools.refresh();

      expect(tools.view.value).toBeUndefined();
    });
  });

  describe('stations in view', () => {
    // Central spans lon 0-1 (station point to entrance); Annex sits at lon 10.
    // Both use level L1, whose outline spans them, as a shared level's can.
    const at = (entity: Entity, loc: [number, number]): Entity => ({ ...entity, loc });
    const twoStations = () => [
      at(node('s1', { location_type: '1', stop_id: 'CENTRAL', stop_name: 'Central' }), [0, 0]),
      at(node('s2', { location_type: '1', stop_id: 'ANNEX', stop_name: 'Annex' }), [10, 0]),
      at(node('e1', { location_type: '2', parent_station: 'CENTRAL' }), [1, 0]),
      at(node('n0', { location_type: '3', parent_station: 'CENTRAL', level_id: 'L1' }), [0, 0]),
      at(node('n1', { location_type: '3', parent_station: 'ANNEX', level_id: 'L1' }), [10, 0]),
      way('a1', ['d1', 'd2', 'd3', 'd1'], { area: 'yes', level_id: 'L1', level_index: '-1' }),
      at(node('d1'), [-1, -1]), at(node('d2'), [11, -1]), at(node('d3'), [11, 1])
    ];

    /** A context whose map shows lon `west` to `east` (lat -1 to 1). */
    function contextWithView(west: number, east: number) {
      const context = fakeContext(twoStations());
      const view = { min: [west, -1], max: [east, 1] };
      const drawListeners: (() => void)[] = [];
      (context.systems.map as any).extent = () => view;
      (context.systems.gfx as any).on = (event: string, fn: () => void) => {
        if (event === 'draw') drawListeners.push(fn);
      };
      return { context, moveMap: (newWest: number, newEast: number) => {
        view.min[0] = newWest;
        view.max[0] = newEast;
        drawListeners.forEach(fn => fn());
      } };
    }

    it('lists the stations whose station point or stops span part of the view', () => {
      expect([...new Rapid3LevelTools(contextWithView(0.9, 1.1).context).visibleStationIds.value!]).toEqual(['CENTRAL']);
      // Zoomed in between Central's station point and entrance.
      expect([...new Rapid3LevelTools(contextWithView(0.4, 0.6).context).visibleStationIds.value!]).toEqual(['CENTRAL']);
      expect([...new Rapid3LevelTools(contextWithView(9, 11).context).visibleStationIds.value!]).toEqual(['ANNEX']);
    });

    it('doesn\'t list a station just because a level it shares has an outline in view', () => {
      // Only the shared L1 outline (lon -1 to 11) is in view here.
      expect([...new Rapid3LevelTools(contextWithView(5, 6).context).visibleStationIds.value!]).toEqual([]);
    });

    it('updates as the map moves', () => {
      vi.useFakeTimers();
      try {
        const { context, moveMap } = contextWithView(-0.5, 0.5);
        const tools = new Rapid3LevelTools(context);

        moveMap(9.5, 10.5);
        expect([...tools.visibleStationIds.value!]).toEqual(['CENTRAL']); // batched
        vi.advanceTimersByTime(150);
        expect([...tools.visibleStationIds.value!]).toEqual(['ANNEX']);

        // Redraws that don't change what's in view leave the list as is.
        const listed = tools.visibleStationIds.value;
        moveMap(9.6, 10.6);
        vi.advanceTimersByTime(150);
        expect(tools.visibleStationIds.value).toBe(listed);
      } finally {
        vi.useRealTimers();
      }
    });

    it('leaves stations unfiltered when the view can\'t be checked', () => {
      const tools = new Rapid3LevelTools(fakeContext(twoStations()));
      expect(tools.visibleStationIds.value).toBeUndefined();
    });
  });

  describe('reference field choices', () => {
    const data = () => [
      ...station(), // levels L0 (Street) and L1 (Concourse), both drawn
      node('n9', { level_id: 'ROOF', stop_name: 'Roof' }), // level with no outline
      node('s1', { location_type: '1', stop_id: 'CENTRAL', stop_name: 'Central' }),
      node('s2', { location_type: '1', stop_id: 'ANNEX' }),
      node('p1', { location_type: '0', stop_id: 'P1', stop_name: 'Platform 1', parent_station: 'CENTRAL' }),
      node('p2', { stop_id: 'P2', parent_station: 'CENTRAL' }), // empty location_type = platform
      node('b1', { location_type: '4', parent_station: 'P1' })
    ];

    it('offers drawn levels for level_id, lowest first, described by name and station', () => {
      const tools = new Rapid3LevelTools(fakeContext(data()));
      expect(tools.referenceChoices('level_id')).toEqual([
        { value: 'L1', label: 'Concourse (L1)', description: 'Concourse · No station' },
        { value: 'L0', label: 'Street (L0)', description: 'Street · No station' }
      ]);

      // Stations whose stops use a level describe it (all of them, for a shared
      // level); an unnamed level is described by its stations alone.
      const tools2 = new Rapid3LevelTools(fakeContext([
        ...data(),
        way('a5', ['d1', 'd2', 'd3', 'd1'], { area: 'yes', level_id: 'J02_L5', level_index: '5' }),
        node('e5', { location_type: '2', parent_station: 'CENTRAL', level_id: 'J02_L5' }),
        node('e6', { location_type: '2', parent_station: 'ANNEX', level_id: 'L0' }),
        node('e7', { location_type: '2', parent_station: 'CENTRAL', level_id: 'L0' })
      ]));
      expect(tools2.referenceChoices('level_id')!.map(c => [c.value, c.label, c.description])).toEqual([
        ['L1', 'Concourse (L1)', 'Concourse · No station'],
        ['L0', 'Street (L0)', 'Street · ANNEX, Central'],
        ['J02_L5', 'J02_L5', 'Central']
      ]);
    });

    it('offers stations for parent_station, or platforms for a boarding area', () => {
      const tools = new Rapid3LevelTools(fakeContext(data()));
      expect(tools.referenceChoices('parent_station', 'p1')).toEqual([
        { value: 'ANNEX', label: 'ANNEX' },
        { value: 'CENTRAL', label: 'Central (CENTRAL)' }
      ]);
      // Platforms without a stop_id (n1, and n9 with an empty location_type) are
      // offered under a suggested one.
      expect(tools.referenceChoices('parent_station', 'b1')).toEqual([
        { value: 'P2', label: 'P2' },
        { value: 'P1', label: 'Platform 1 (P1)' },
        { value: 'PLATFORM_A', label: 'Platform A (new stop_id PLATFORM_A)' },
        { value: 'ROOF', label: 'Roof (new stop_id ROOF)' }
      ]);
      expect(tools.referenceChoices('stop_name')).toBeUndefined();
    });

    it('labels the choices in Rapid\'s strings so fields show names', () => {
      const context = fakeContext(data());
      const set = vi.fn();
      (context.systems as any).l10n = { localeCode: 'en-GB', _store: { set } };

      new Rapid3LevelTools(context);

      expect(set).toHaveBeenCalledWith(['en', 'tagging', 'presets', 'fields', 'level_id', 'options', 'L1'], 'Concourse (L1)');
      expect(set).toHaveBeenCalledWith(['en-GB', 'tagging', 'presets', 'fields', 'parent_station', 'options', 'CENTRAL'], 'Central (CENTRAL)');
      expect(set).toHaveBeenCalledWith(['en', 'tagging', 'presets', 'fields', 'parent_station', 'options', 'P1'], 'Platform 1 (P1)');
    });
  });

  describe('stations without a stop_id', () => {
    const data = () => [
      node('s1', { location_type: '1', stop_name: 'Central' }), // no stop_id yet
      node('e1', { location_type: '2' })
    ];

    it('offers them as a parent_station under a suggested stop_id', () => {
      const tools = new Rapid3LevelTools(fakeContext(data()));
      expect(tools.referenceChoices('parent_station', 'e1')).toEqual([
        { value: 'STN_CENTRAL', label: 'Central (new stop_id STN_CENTRAL)' }
      ]);
    });

    it('gives the station that stop_id when a stop picks it, in the same undo step', () => {
      const context = fakeContext(data());
      (context as any).selectedIDs = () => ['e1'];
      new Rapid3LevelTools(context);

      // The user picks "Central" for the entrance's parent_station.
      context.local.set('e1', { ...context.graph.hasEntity('e1')!, tags: { location_type: '2', parent_station: 'STN_CENTRAL' } });
      context.systems.editor.emit('stablechange');

      expect(context.graph.hasEntity('s1')!.tags).toEqual({ location_type: '1', stop_name: 'Central', stop_id: 'STN_CENTRAL' });
      expect(context.systems.editor.commitAppend).toHaveBeenCalledWith({ annotation: 'Changed tags', selectedIDs: ['e1'], selectionAfter: ['e1'] });
      expect(context.systems.editor.commit).not.toHaveBeenCalled();

      // Nothing more to write after that.
      context.systems.editor.emit('stablechange');
      expect(context.systems.editor.commitAppend).toHaveBeenCalledTimes(1);
    });

    it('keeps the user\'s undo label with Rapid 3.0.0-pre.5, which has getUndoEdit instead of getUndoAnnotation', () => {
      const context = fakeContext(data());
      const editor = context.systems.editor as any;
      delete editor.getUndoAnnotation;
      editor.getUndoEdit = () => ({ label: 'Changed tags' });
      new Rapid3LevelTools(context);

      context.local.set('e1', { ...context.graph.hasEntity('e1')!, tags: { location_type: '2', parent_station: 'STN_CENTRAL' } });
      editor.emit('stablechange');

      expect(editor.commitAppend).toHaveBeenCalledWith(expect.objectContaining({ annotation: 'Changed tags' }));
    });

    it('writes nothing while no stop uses the suggestion', () => {
      const context = fakeContext(data());
      new Rapid3LevelTools(context);

      context.systems.editor.emit('stablechange');

      expect(context.systems.editor.perform).not.toHaveBeenCalled();
      expect(context.graph.hasEntity('s1')!.tags!.stop_id).toBeUndefined();
    });
  });

  describe('outlining levels', () => {
    const at = (entity: Entity, loc: [number, number]) => ({ ...entity, loc });
    const data = () => [
      ...station(), // L0 and L1 drawn
      at(node('r1', { level_id: 'ROOF', stop_name: 'Roof A' }), [-122.300, 47.600]),
      at(node('r2', { level_id: 'ROOF', stop_name: 'Roof B' }), [-122.299, 47.601]),
      at(node('m1', { level_id: 'MEZ', stop_name: 'Mezzanine' }), [-122.3, 47.6])
    ];

    it('numbers new outlines by station: above that station\'s levels, in the panel\'s order', () => {
      const context = fakeContext([
        node('s1', { location_type: '1', stop_id: 'STN_N06' }),
        node('s2', { location_type: '1', stop_id: 'STN_K01' }),
        // N06: L1 is drawn (index 0); L2 and L3 have no outline.
        way('a1', ['d1', 'd2', 'd3', 'd1'], { area: 'yes', level_id: 'N06_L1', level_index: '0' }),
        at(node('d1'), [0, 0]), at(node('d2'), [0.001, 0]), at(node('d3'), [0.001, 0.001]),
        at(node('n1', { location_type: '3', parent_station: 'STN_N06', level_id: 'N06_L1' }), [0, 0]),
        at(node('n3', { location_type: '3', parent_station: 'STN_N06', level_id: 'N06_L3' }), [0, 0]),
        at(node('n2', { location_type: '3', parent_station: 'STN_N06', level_id: 'N06_L2' }), [0, 0]),
        // K01 has nothing drawn yet, and a far higher index elsewhere doesn't matter.
        at(node('k1', { location_type: '3', parent_station: 'STN_K01', level_id: 'K01_L1' }), [1, 1]),
        way('a9', ['d1', 'd2', 'd3', 'd1'], { area: 'yes', level_id: 'X_L9', level_index: '274' })
      ]);
      const tools = new Rapid3LevelTools(context);

      expect(tools.outlineMissingLevels()).toBe(3);
      const indexOf = (levelId: string) => graphEntities(context.graph)
        .find(e => e.type === 'way' && e.tags?.level_id === levelId && e.id.startsWith('w-'))!.tags!.level_index;
      expect([indexOf('N06_L2'), indexOf('N06_L3'), indexOf('K01_L1')]).toEqual(['1', '2', '0']);
    });

    it('boxes a level\'s stops in a new outline, stacked on top, and selects it', () => {
      const context = fakeContext(data());
      const tools = new Rapid3LevelTools(context);

      const [wayId] = tools.outlineLevels(['ROOF']);

      const outline = context.graph.hasEntity(wayId!)!;
      expect(outline.tags).toEqual({ area: 'yes', level_id: 'ROOF', level_index: '1' });
      expect(outline.nodes).toHaveLength(5);
      expect(outline.nodes![0]).toBe(outline.nodes![4]); // closed
      const corners = outline.nodes!.slice(0, 4).map(id => context.graph.hasEntity(id)!.loc!);
      expect(Math.min(...corners.map(([lon]) => lon))).toBeLessThan(-122.300);
      expect(Math.max(...corners.map(([, lat]) => lat))).toBeGreaterThan(47.601);

      expect(context.systems.editor.commit).toHaveBeenCalledWith({ annotation: 'Outlined level ROOF', selectedIDs: [wayId], selectionAfter: [wayId] });
      expect(context.enter).toHaveBeenCalledWith('select-osm', { selection: { osm: [wayId] } });
      expect(tools.levels.value.find(level => level.levelId === 'ROOF')!.areaIds).toEqual([wayId]);
    });

    it('outlines several levels in one edit, each with its own index', () => {
      const context = fakeContext(data());
      const tools = new Rapid3LevelTools(context);

      const wayIds = tools.outlineLevels(['MEZ', 'ROOF']);

      expect(wayIds).toHaveLength(2);
      expect(wayIds.map(id => context.graph.hasEntity(id)!.tags!.level_index)).toEqual(['1', '2']);
      expect(context.systems.editor.perform).toHaveBeenCalledTimes(1);
      expect(context.systems.editor.commit).toHaveBeenCalledWith({ annotation: 'Outlined 2 levels', selectedIDs: wayIds, selectionAfter: wayIds });
      expect(context.enter).not.toHaveBeenCalled();
    });

    it('skips levels that already have an outline or aren\'t known', () => {
      const context = fakeContext(data());
      const tools = new Rapid3LevelTools(context);

      expect(tools.outlineLevels(['L0', 'NOPE'])).toEqual([]);
      expect(context.systems.editor.perform).not.toHaveBeenCalled();
    });
  });

  describe('fading far ends of connections', () => {
    // L0 platform n1 --elevator w9-- n2 on L1: on L0, n2 is drawn only as the far end.
    const data = () => [...station(), way('w9', ['n1', 'n2'], { pathway_mode: '5' })];

    // Rapid's point feature: the style setter is inherited, as in Rapid, where
    // it's on AbstractPixiFeature. The OSM layer sets a point's style after its data.
    function fakePointClass() {
      class AbstractPixiFeature {
        _style: any = null;
        constructor(public layer: { id: string }, public data: { id: string }) {}
        get style() { return this._style; }
        set style(props: any) { this._style = props; }
      }
      class PixiFeaturePoint extends AbstractPixiFeature {}
      (globalThis as any).Rapid.PixiFeaturePoint = PixiFeaturePoint;
      return PixiFeaturePoint;
    }
    const styled = (point: any, style: any = { marker: { image: 'largeCircle' }, icon: { image: 'stop' } }) => {
      point.style = style;
      return { marker: point.style.marker.opacity ?? 1, icon: point.style.icon.opacity ?? 1 };
    };

    it('fades the marker and icon of a stop outside the shown level, as the OSM layer styles it', () => {
      const Point = fakePointClass();
      const tools = new Rapid3LevelTools(fakeContext(data()));
      const [n1, n2, n3] = ['n1', 'n2', 'n3'].map(id => new Point({ id: 'osm' }, { id }));

      expect(styled(n2)).toEqual({ marker: 1, icon: 1 }); // everything shown

      tools.showLevel('L0');
      // n2 is on L1; n1 is on L0, and n3 (an entrance with no level) isn't outside.
      expect(styled(n2)).toEqual({ marker: FAR_END_ALPHA, icon: FAR_END_ALPHA });
      expect(styled(n1)).toEqual({ marker: 1, icon: 1 });
      expect(styled(n3)).toEqual({ marker: 1, icon: 1 });

      tools.showView(undefined);
      expect(styled(n2)).toEqual({ marker: 1, icon: 1 });
    });

    it('fades from the opacity Rapid gave the style, and keeps the rest of it', () => {
      const Point = fakePointClass();
      const tools = new Rapid3LevelTools(fakeContext(data()));
      const n2 = new Point({ id: 'osm' }, { id: 'n2' });
      tools.showLevel('L0');

      n2.style = { marker: { image: 'largeCircle', opacity: 0.5 }, icon: { image: 'stop' }, label: { color: 1 } };

      expect(n2.style).toEqual({
        marker: { image: 'largeCircle', opacity: 0.5 * FAR_END_ALPHA },
        icon: { image: 'stop', opacity: FAR_END_ALPHA },
        label: { color: 1 }
      });
    });

    it('leaves points of other layers alone, even with the same ID', () => {
      const Point = fakePointClass();
      const tools = new Rapid3LevelTools(fakeContext(data()));
      tools.showLevel('L0');

      expect(styled(new Point({ id: 'rapid' }, { id: 'n2' }))).toEqual({ marker: 1, icon: 1 });
    });

    it('styles every point again when the view changes, by marking the OSM layer dirty', () => {
      fakePointClass();
      const context = fakeContext(data());
      const tools = new Rapid3LevelTools(context);

      tools.showLevel('L0');

      // The map marks its OSM layer dirty on 'filterchange'; a dirty feature is styled again.
      expect(context.systems.filters.emit).toHaveBeenCalledWith('filterchange');
    });

    it('is installed once, however many level tools there are', () => {
      const Point = fakePointClass();
      new Rapid3LevelTools(fakeContext(data()));
      const installed = Object.getOwnPropertyDescriptor(Point.prototype, 'style')!.set;
      new Rapid3LevelTools(fakeContext(data()));

      expect(installed).toBeDefined();
      expect(Object.getOwnPropertyDescriptor(Point.prototype, 'style')!.set).toBe(installed);
    });
  });

  describe('selecting level outlines', () => {
    it('selects a level\'s outline without moving the map', () => {
      const context = fakeContext(station());
      const tools = new Rapid3LevelTools(context);

      tools.selectLevelOutline('L0');

      expect(context.enter).toHaveBeenCalledWith('select-osm', { selection: { osm: ['a0'] } });
      expect(context.systems.map.fitEntitiesEase).not.toHaveBeenCalled();
    });

    it('does nothing for a level without an outline', () => {
      const context = fakeContext([...station(), node('n9', { level_id: 'ROOF', stop_name: 'Roof' })]);
      new Rapid3LevelTools(context).selectLevelOutline('ROOF');

      expect(context.enter).not.toHaveBeenCalled();
    });

    it('deselects only when level outlines are what\'s selected', () => {
      const context = fakeContext(station());
      const tools = new Rapid3LevelTools(context);

      (context as any).selectedIDs = () => ['n1'];
      tools.selectLevelOutline();
      expect(context.enter).not.toHaveBeenCalled();

      (context as any).selectedIDs = () => ['a0'];
      tools.selectLevelOutline();
      expect(context.enter).toHaveBeenCalledWith('browse');
    });
  });
});

describe('changedStopLevels', () => {
  const stop = (id: string, levelId?: string, extra: Record<string, string> = {}) =>
    node(id, { location_type: '3', ...(levelId ? { level_id: levelId } : {}), ...extra });
  const levels = (changes: [string, { base?: Entity; head?: Entity }][]) =>
    [...changedStopLevels({ changes: new Map(changes) })].sort();

  it('lists the levels stops moved on or off, before and after', () => {
    expect(levels([['n1', { base: stop('n1', 'L0'), head: stop('n1', 'L1') }]])).toEqual(['L0', 'L1']);
    expect(levels([['n2', { base: undefined, head: stop('n2', 'L2') }]])).toEqual(['L2']); // added
    expect(levels([['n3', { base: stop('n3', 'L3'), head: undefined }]])).toEqual(['L3']); // deleted
    expect(levels([['n4', { base: stop('n4'), head: stop('n4', 'L4') }]])).toEqual(['L4']); // level set
  });

  it('ignores edits that keep a stop on its level, and features that aren\'t stops', () => {
    expect(levels([['n1', { base: stop('n1', 'L0'), head: stop('n1', 'L0', { stop_name: 'x' }) }]])).toEqual([]);
    expect(levels([['c1', { base: node('c1'), head: undefined }]])).toEqual([]);
    expect(levels([['w1', { base: way('w1', ['a', 'b'], { level_id: 'L0' }), head: undefined }]])).toEqual([]);
    expect([...changedStopLevels(undefined)]).toEqual([]);
  });
});

describe('reference drawings', () => {
  const URL_L0 = '/api/v1/job/download/7?file=s/reference/street.geojson';
  const drawing = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { role: 'barrier' }, geometry: { type: 'LineString', coordinates: [[-122.3, 47.6], [-122.2999, 47.6]] } },
      { type: 'Feature', properties: { role: 'stair' }, geometry: { type: 'Polygon', coordinates: [[[-122.3, 47.6], [-122.2999, 47.6], [-122.2999, 47.6001], [-122.3, 47.6]]] } },
      { type: 'Feature', properties: { role: 'label' }, geometry: { type: 'Point', coordinates: [-122.3, 47.6] } }
    ]
  };
  // Station data whose street level (L0) outline names a reference drawing.
  const withReference = () => station().map(entity => (entity.id === 'a0'
    ? { ...entity, tags: { ...entity.tags, 'ext:reference_url': URL_L0 } }
    : entity));

  /** A fake of the Pixi Graphics the drawing is made with, recording its calls. */
  class FakeGraphics {
    label = '';
    eventMode = '';
    calls: unknown[][] = [];
    parent: unknown;
    position = { set: (...args: number[]) => this.calls.push(['position', ...args]) };
    clear() {
      this.calls = [];
      return this;
    }

    moveTo(x: number, y: number) {
      this.calls.push(['moveTo', x, y]);
      return this;
    }

    lineTo(x: number, y: number) {
      this.calls.push(['lineTo', x, y]);
      return this;
    }

    closePath() {
      this.calls.push(['closePath']);
      return this;
    }

    stroke(style: unknown) {
      this.calls.push(['stroke', style]);
      return this;
    }
  }

  // The station highlight draws in the same group, with these too.
  class FakeContainer {
    label = '';
    eventMode = '';
    parent: unknown;
    removeChildren() {
      return [];
    }
  }

  function drawingContext() {
    const context = fakeContext(withReference());
    const children: { label: string; parent?: unknown }[] = [];
    const group = {
      children,
      addChild(child: { label: string; parent?: unknown }) {
        child.parent = group;
        children.push(child);
      },
      addChildAt(child: { label: string; parent?: unknown }, index: number) {
        child.parent = group;
        children.splice(index, 0, child);
      },
      getChildIndex(child: { label: string }) {
        return children.indexOf(child);
      },
      /** The reference drawing's graphics, once made. */
      get drawing() {
        return children.find(child => child.label === 'gtfs-reference-drawing') as FakeGraphics | undefined;
      }
    };
    (context.systems.gfx as any).scene = { groups: new Map([['debug-under', group]]) };
    (context.systems.gfx as any).deferredRedraw = vi.fn();
    (globalThis as any).PIXI = { Graphics: FakeGraphics, Container: FakeContainer, Text: FakeContainer };
    (globalThis as any).Rapid.sdk = { projWgs84ToWorld: ([lon, lat]: [number, number]) => [lon * 1e4, lat * 1e4] };
    return { context, group };
  }

  afterEach(() => {
    delete (globalThis as any).PIXI;
  });

  it('finds the reference URLs on a level\'s outlines', () => {
    expect(referenceUrls(withReference(), 'L0')).toEqual([URL_L0]);
    expect(referenceUrls(withReference(), 'L1')).toEqual([]);
  });

  it('draws a drawing\'s lines and outlines, colored by role, but not its points', () => {
    expect(referencePaths(drawing).map(path => [path.role, path.color, path.coordinates.length, path.closed])).toEqual([
      ['barrier', REFERENCE_STYLE.roleColors.barrier, 2, false],
      ['stair', REFERENCE_STYLE.roleColors.stair, 4, true]
    ]);
  });

  it('gives each role its own color, none of them gray, and lists the roles a drawing uses as its legend', () => {
    const colors = Object.values(REFERENCE_STYLE.roleColors);
    expect(new Set([...colors, REFERENCE_STYLE.defaultColor]).size).toBe(colors.length + 1);
    // No grays (or near-grays): every color's channels differ by more than a little, except white.
    const channels = (color: number) => [color >> 16, (color >> 8) & 0xff, color & 0xff];
    for (const color of [...colors, REFERENCE_STYLE.defaultColor].filter(c => c !== 0xffffff)) {
      expect(Math.max(...channels(color)) - Math.min(...channels(color))).toBeGreaterThan(96);
    }
    expect(Object.keys(REFERENCE_STYLE.roleNames).sort()).toEqual(Object.keys(REFERENCE_STYLE.roleColors).sort());

    expect(referenceLegend([{ role: 'stair' }, { role: 'barrier' }, { role: undefined }, { role: 'stair' }])).toEqual([
      { label: 'Walls', color: '#e040fb' },
      { label: 'Stairs', color: '#ff6d00' },
      { label: 'Other linework', color: '#aeea00' }
    ]);
  });

  it('loads and draws the shown level\'s drawing under the map data, and clears it for other levels', async () => {
    const { context, group } = drawingContext();
    const fetchReference = vi.fn(async () => drawing);
    const tools = new Rapid3LevelTools(context, { fetchReference });

    tools.showLevel('L0');
    expect(tools.referenceDrawing.value).toEqual({ levelId: 'L0', status: 'loading' });
    await vi.waitFor(() => expect(tools.referenceDrawing.value?.status).toBe('shown'));

    expect(fetchReference).toHaveBeenCalledWith(URL_L0);
    expect(tools.referenceDrawing.value!.legend!.map(entry => entry.label)).toEqual(['Walls', 'Stairs']);
    const graphics = group.drawing!;
    // Drawn relative to its first point, in 1px lines.
    expect(graphics.calls[0]).toEqual(['position', -1223000, 476000]);
    // 1px lines at any zoom.
    expect(graphics.calls.filter(call => call[0] === 'stroke')).toEqual([
      ['stroke', { width: 1, color: REFERENCE_STYLE.roleColors.barrier, alpha: REFERENCE_STYLE.alpha, pixelLine: true }],
      ['stroke', { width: 1, color: REFERENCE_STYLE.roleColors.stair, alpha: REFERENCE_STYLE.alpha, pixelLine: true }]
    ]);
    expect(graphics.calls[1]).toEqual(['moveTo', 0, 0]);

    // Over the station highlight's shading, under its labels.
    expect(group.children.map(child => child.label))
      .toEqual(['gtfs-station-highlight', 'gtfs-reference-drawing', 'gtfs-station-highlight-labels']);

    tools.showLevel('L1'); // no drawing
    await vi.waitFor(() => expect(tools.referenceDrawing.value).toBeUndefined());
    expect(graphics.calls).toEqual([]);

    tools.showLevel('L0'); // loaded once
    await vi.waitFor(() => expect(tools.referenceDrawing.value?.status).toBe('shown'));
    expect(fetchReference).toHaveBeenCalledTimes(1);
  });

  it('hides and shows drawings', async () => {
    const { context, group } = drawingContext();
    const tools = new Rapid3LevelTools(context, { fetchReference: async () => drawing });
    tools.showLevel('L0');
    await vi.waitFor(() => expect(tools.referenceDrawing.value?.status).toBe('shown'));

    tools.toggleReferenceDrawings();
    await vi.waitFor(() => expect(tools.referenceDrawing.value).toEqual({ levelId: 'L0', status: 'hidden' }));
    expect(group.drawing!.calls).toEqual([]);

    tools.toggleReferenceDrawings();
    await vi.waitFor(() => expect(tools.referenceDrawing.value?.status).toBe('shown'));
    expect(group.drawing!.calls.length).toBeGreaterThan(0);
  });

  it('reports a drawing that couldn\'t load, and tries again on Retry', async () => {
    const { context } = drawingContext();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchReference = vi.fn()
      .mockRejectedValueOnce(new Error('403'))
      .mockResolvedValueOnce(drawing);
    const tools = new Rapid3LevelTools(context, { fetchReference });

    tools.showLevel('L0');
    await vi.waitFor(() => expect(tools.referenceDrawing.value).toEqual({ levelId: 'L0', status: 'failed' }));

    await tools.updateReferenceDrawing();
    expect(tools.referenceDrawing.value).toMatchObject({ levelId: 'L0', status: 'shown' });
    expect(fetchReference).toHaveBeenCalledTimes(2);
  });

  it('ignores a drawing that finishes loading after the view changed', async () => {
    const { context, group } = drawingContext();
    let finish!: (value: unknown) => void;
    const tools = new Rapid3LevelTools(context, {
      fetchReference: () => new Promise((resolve) => {
        finish = resolve;
      })
    });

    tools.showLevel('L0');
    tools.showLevel(undefined);
    finish(drawing);
    await Promise.resolve();
    await Promise.resolve();

    expect(tools.referenceDrawing.value).toBeUndefined();
    expect(group.drawing?.calls ?? []).toEqual([]);
  });

  it('shows no drawings without a way to fetch them', () => {
    const tools = new Rapid3LevelTools(fakeContext(withReference()));
    tools.showLevel('L0');
    expect(tools.referenceDrawing.value).toBeUndefined();
  });
});

describe('with Rapid 3.0.0-pre.4', () => {
  it('starts and lists the levels', () => {
    const tools = new Rapid3LevelTools(fakePre4Context(station()));

    expect(tools.levels.value.map(level => level.levelId)).toEqual(['L1', 'L0']);
  });

  it('lists loaded and locally added features, leaving out local deletions', () => {
    const context = fakePre4Context(station());
    context.local.set('n4', node('n4', { location_type: '3', level_id: 'L1' }));
    context.local.set('n3', undefined);

    const ids = graphEntities(context.graph).map(entity => entity.id);

    expect(ids).toContain('a0');
    expect(ids).toContain('n4');
    expect(ids).not.toContain('n3');
  });

  it('selects features with the select mode, by entity ID', () => {
    const context = fakePre4Context(station());
    const tools = new Rapid3LevelTools(context);

    tools.select('n1');
    tools.selectLevelOutline('L0');

    expect(context.enter).toHaveBeenCalledWith('select', { selection: ['n1'] });
    expect(context.enter).toHaveBeenCalledWith('select', { selection: ['a0'] });
    expect(context.enter).not.toHaveBeenCalledWith('select-osm', expect.anything());
  });
});

describe('commits across Rapid builds', () => {
  it('give what\'s selected after the edit both as selectedIDs (before 3.0.0-pre.5) and selectionAfter', () => {
    expect(commitProps('Outlined level L1', ['w1'])).toEqual({
      annotation: 'Outlined level L1',
      selectedIDs: ['w1'],
      selectionAfter: ['w1']
    });
  });

  it('read the undo label from getUndoAnnotation, or from getUndoEdit from 3.0.0-pre.5', () => {
    expect(undoLabel({ getUndoAnnotation: () => 'Changed tags' })).toBe('Changed tags');
    expect(undoLabel({ getUndoEdit: () => ({ label: 'Moved a point' }) })).toBe('Moved a point');
    expect(undoLabel({ getUndoEdit: () => undefined })).toBeUndefined();
    expect(undoLabel({})).toBeUndefined();
  });
});
