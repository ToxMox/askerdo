import { Check, Copy } from "lucide-react";
import { useId, useRef, useState } from "react";
import { isAskerDoStyleRecord, askerdoStyleSectionId } from "./styleRecord";
import { commentRecord, type StyleComment } from "./t3Context";
import { useWindow } from "./t3Parts";
import { marks } from "./artwork";
import { amber, sky, success, violet } from "./palette";

// The heading of a reply style in T3's card of a review comment. T3 keeps the card's text, keys and focus, and draws its own
// heading for every other comment.
export function StyleDetails({ comment }: { comment: StyleComment }) {
  const style = comment.sectionId === askerdoStyleSectionId ? commentRecord(comment) : null;
  return isAskerDoStyleRecord(style) && style.text === comment.text ? <StyleHeading key={comment.id} request={style.text} /> : null;
}

// T3 initially focuses the first control in a review popover. Keep that
// control at the beginning of this request, above the Markdown table actions.
function StyleHeading({ request }: { request: string }) {
  const { navigator } = useWindow();
  const hint = useId();
  const pending = useRef(false);
  const [result, report] = useState<"idle" | "copying" | "copied" | "failed">("idle");
  async function copy() {
    if (pending.current) return;
    pending.current = true;
    report("copying");
    try {
      await navigator.clipboard.writeText(request);
      report("copied");
    } catch {
      report("failed");
    } finally {
      pending.current = false;
    }
  }
  const copied = result === "copied";
  const Icon = copied ? Check : Copy;
  return <div data-askerdo-style-details="" className="border-b border-border/70 pb-2 [&+*]:hidden">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <img src={marks.quiet} alt="" width="20" height="20" draggable={false}
          className="size-5 shrink-0 select-none [color-scheme:light] dark:[color-scheme:dark]" />
        <div>
          <div className={"text-xs font-medium " + sky.ink}>AskerDo</div>
          <div className="text-sm font-semibold text-foreground">Reply style</div>
        </div>
      </div>
      <button type="button" aria-describedby={hint} aria-disabled={result === "copying"} onClick={copy}
        className={"inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border border-border " +
          "px-2.5 py-1 text-xs font-medium hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-offset-2 " +
          "focus-visible:outline-ring " + (copied ? success : violet)}>
        <Icon aria-hidden="true" className="size-3.5" />
        Copy request
      </button>
    </div>
    <div id={hint} role="status" className={result === "failed" ? "mt-1.5 text-xs " + amber : "sr-only"}>
      {result === "failed" ? "Could not copy. Select the request below to copy it manually." :
        copied ? "Request copied." : result === "copying" ? "Copying request." : ""}
    </div>
  </div>;
}
