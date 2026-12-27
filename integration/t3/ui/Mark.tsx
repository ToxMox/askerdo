import { marks } from "./artwork";

export function Mark({ count = 0, blocking = 0 }: { count?: number | undefined; blocking?: number | undefined }) {
  const face = blocking > 0 ? "blocking" : count > 0 ? "waiting" : "quiet";
  return <img data-askerdo-mark={face} src={marks[face]} alt="" width="20" height="20" draggable={false}
    className="size-5 shrink-0 select-none [color-scheme:light] dark:[color-scheme:dark]" />;
}
