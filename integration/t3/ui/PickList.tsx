import { Search } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { RecordNumber } from "./RecordLink";
import { muted } from "./styles";

export type Pick = { key: string; group?: string | undefined; name: string; number?: string | undefined; note?: ReactNode; lead?: ReactNode; disabled?: boolean };

// A field over a list. Typing filters, the arrows move and Enter opens, without leaving the field.
export function PickList<T extends Pick>({ label, placeholder, query, type, rows, pick, empty, field = true, autoFocus = true, className = "", opened }: {
  label: string; placeholder: string; query: string; type: (value: string) => void; rows: readonly T[];
  pick: (row: T) => void; empty: ReactNode; field?: boolean; autoFocus?: boolean; className?: string;
  // Closes the list once a press on a number showed its record.
  opened?: (() => void) | undefined;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [chosen, choose] = useState<string>();
  const at = Math.max(0, rows.findIndex(row => row.key === chosen));
  const current = rows[at];
  useLayoutEffect(() => { if (autoFocus) (field ? input.current : list.current)?.focus({ preventScroll: true }); }, []);
  useLayoutEffect(() => {
    if (chosen !== undefined) list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [chosen]);
  function key(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    const next = { ArrowDown: Math.min(rows.length - 1, at + 1), ArrowUp: Math.max(0, at - 1),
      PageDown: Math.min(rows.length - 1, at + 8), PageUp: Math.max(0, at - 8) }[event.key];
    if (event.key === "Enter" && current) { event.preventDefault(); event.stopPropagation(); if (!current.disabled) pick(current); }
    else if (next !== undefined && rows[next]) { event.preventDefault(); event.stopPropagation(); choose(rows[next].key); }
  }
  const option = (i: number) => id + "-" + i;
  return <div className={"flex min-h-0 min-w-0 flex-col " + className}>
    {field && <label className="flex shrink-0 items-center gap-2 border-b border-border px-3 focus-within:border-ring">
      <Search aria-hidden="true" className={"size-4 shrink-0 " + muted} />
      <input ref={input} type="text" role="combobox" aria-label={label} aria-expanded aria-controls={id} aria-autocomplete="list"
        aria-activedescendant={current ? option(at) : undefined} placeholder={placeholder} value={query} spellCheck={false} autoComplete="off"
        onChange={event => { choose(undefined); type(event.target.value); }} onKeyDown={key}
        className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground pointer-coarse:h-12 pointer-coarse:text-base" />
    </label>}
    <div ref={list} role="listbox" id={id} aria-label={label} tabIndex={field ? -1 : 0} aria-activedescendant={!field && current ? option(at) : undefined}
      onKeyDown={field ? undefined : key} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5 outline-none">
      {rows.map((row, i) => <div key={row.key} role="presentation">
        {row.group && row.group !== rows[i - 1]?.group && <div aria-hidden="true"
          className={"px-2 pb-1 text-xs font-semibold " + muted + (i ? " pt-3" : " pt-1")}>{row.group}</div>}
        <div role="option" id={option(i)} aria-selected={i === at} aria-disabled={row.disabled || undefined}
          onPointerMove={() => { if (row.key !== chosen) choose(row.key); }}
          onPointerDown={event => event.preventDefault()} onClick={() => { if (!row.disabled) pick(row); }}
          className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 aria-disabled:cursor-default aria-selected:bg-foreground/8 pointer-coarse:min-h-11">
          {row.lead}
          <span className="flex min-w-0 flex-1 items-baseline gap-1.5"><bdi className="min-w-0 truncate font-medium">{row.name}</bdi>{row.number && <RecordNumber within id={row.number} tabIndex={-1} opened={opened} />}</span>
          {row.note != null && <span className={"max-w-[45%] shrink-0 truncate text-xs tabular-nums " + muted}>{row.note}</span>}
        </div>
      </div>)}
      {!rows.length && <div className={"px-2 py-3 " + muted}>{empty}</div>}
    </div>
  </div>;
}
