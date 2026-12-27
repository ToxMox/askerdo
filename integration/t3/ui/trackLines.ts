// Lays the open tasks of one track out as a station map. Tasks that wait on each other form a line,
// and branches that can run at the same time get rails of their own.
// Order only follows the links given: board order breaks ties and never makes a link of its own.
export type Link = readonly [from: string, to: string];
export type Rail = {
  at: number;
  // through runs past the row, in joins its station from above, out leaves it below.
  // down is the station's own rail going on.
  part: "through" | "in" | "out" | "down";
  links: Link[];
};
export type Station = { id: string; at: number; rails: Rail[] };
export type Line = { stations: Station[]; width: number };
export type MapLayout = {
  lines: Line[];
  // Tasks with no known link to another open task.
  alone: string[];
  links: number;
  // Links past the last free rail. Their rows still name them in words.
  undrawn: number;
};

export function mapLayout(ids: readonly string[], prerequisites: (id: string) => readonly string[],
  { most = 5, rank = () => 0 }: { most?: number; rank?: (id: string) => number } = {}): MapLayout {
  const known = new Set(ids);
  const before = new Map(ids.map(id => [id, [...new Set(prerequisites(id))].filter(on => on !== id && known.has(on))]));
  const after = new Map<string, string[]>(ids.map(id => [id, []]));
  for (const [id, list] of before) for (const on of list) after.get(on)!.push(id);
  const linked = ids.filter(id => before.get(id)!.length || after.get(id)!.length);
  const byRank = (a: string, b: string) => rank(a) - rank(b);

  const lines: Line[] = [];
  const grouped = new Set<string>();
  let links = 0, undrawn = 0;
  for (const first of [...linked].sort(byRank)) {
    if (grouped.has(first)) continue;
    const group = new Set([first]);
    for (const id of group) for (const near of [...before.get(id)!, ...after.get(id)!]) group.add(near);
    for (const id of group) grouped.add(id);
    const left = linked.filter(id => group.has(id)).sort(byRank);
    const order: string[] = [];
    const place = new Map<string, number>();
    while (left.length) {
      // Stay on the branch just drawn where possible. A loop has no first task, so board order decides.
      const open = left.filter(id => before.get(id)!.every(on => place.has(on)));
      const last = order.at(-1);
      const id = open.find(row => last !== undefined && before.get(row)!.includes(last)) ?? open[0] ?? left[0]!;
      left.splice(left.indexOf(id), 1);
      place.set(id, order.length);
      order.push(id);
    }

    // Each rail in use knows the tasks it still leads to and the links it carries there.
    const rails: ({ to: string[]; links: Link[] } | undefined)[] = [];
    const free = () => {
      const at = rails.findIndex(rail => !rail);
      return at < 0 ? rails.length : at;
    };
    let width = 1;
    const stations = order.map((id, row): Station => {
      const drawn: Rail[] = [];
      const ending: number[] = [];
      for (const [at, rail] of rails.entries()) {
        if (!rail) continue;
        const here = rail.links.filter(link => link[1] === id);
        rail.to = rail.to.filter(to => to !== id);
        rail.links = rail.links.filter(link => link[1] !== id);
        if (rail.to.length) drawn.push({ at, part: "through", links: [...rail.links] });
        else ending.push(at);
        if (here.length) drawn.push({ at, part: "in", links: here });
      }
      for (const at of ending) rails[at] = undefined;
      const at = ending[0] ?? free();
      width = Math.max(width, at + 1);
      const next = after.get(id)!.filter(to => place.get(to)! > row).sort((a, b) => place.get(a)! - place.get(b)!);
      links += after.get(id)!.length;
      undrawn += after.get(id)!.length - next.length;
      const fresh: string[] = [];
      for (const to of next) {
        // Branches that lead to the same task share one rail from here on.
        const shared = rails.findIndex(rail => rail?.to.length === 1 && rail.to[0] === to);
        if (shared < 0) { fresh.push(to); continue; }
        rails[shared]!.links.push([id, to]);
        drawn.push({ at: shared, part: "out", links: [[id, to]] });
      }
      // A station past the last rail stands alone in the column beside them.
      const [straight, ...rest] = at < most ? fresh : [];
      if (at >= most) undrawn += fresh.length;
      if (straight !== undefined) {
        rails[at] = { to: [straight], links: [[id, straight]] };
        drawn.push({ at, part: "down", links: [[id, straight]] });
      }
      if (rest.length) {
        const side = free();
        if (side >= most) undrawn += rest.length;
        else {
          const carried = rest.map((to): Link => [id, to]);
          rails[side] = { to: rest, links: carried };
          drawn.push({ at: side, part: "out", links: [...carried] });
          width = Math.max(width, side + 1);
        }
      }
      return { id, at, rails: drawn };
    });
    lines.push({ stations, width });
  }
  return { lines, alone: ids.filter(id => !grouped.has(id)), links, undrawn };
}

// Everything a task waits on, and everything that waits on it, however far away.
export function reach(id: string, prerequisites: (id: string) => readonly string[], dependents: (id: string) => readonly string[]) {
  const walk = (next: (id: string) => readonly string[]) => {
    const seen = new Set([id]);
    for (const at of seen) for (const near of next(at)) seen.add(near);
    return seen;
  };
  return { before: walk(prerequisites), after: walk(dependents) };
}

// The longest run of tasks that must happen one after another. It sets how soon the work can end.
export function longestChain(layout: MapLayout, prerequisites: (id: string) => readonly string[]) {
  const best = new Map<string, string[]>();
  let longest: string[] = [];
  for (const { stations } of layout.lines) for (const { id } of stations) {
    let chain: string[] = [];
    // Rows are in dependency order, so a prerequisite not seen yet belongs to a loop.
    for (const on of prerequisites(id)) if ((best.get(on)?.length ?? 0) > chain.length) chain = best.get(on)!;
    best.set(id, chain = [...chain, id]);
    if (chain.length > longest.length) longest = chain;
  }
  return longest;
}
