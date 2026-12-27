import { onMac } from "./system";
import { chosenFrontend, protocol } from "./t3Start";

// T3 keeps a chosen frontend through its own updates. When the updated T3 speaks another protocol,
// these screens cannot connect and T3 offers no way back. Plain DOM, so it works before any chat opens.
async function serverProtocol(address: string) {
  // T3 can still be starting.
  for (let tries = 0; tries < 60; tries++) {
    try {
      const answer = await fetch(new URL("/.well-known/t3/environment", address));
      if (answer.ok) return protocol.read(await answer.json());
    } catch { /* tried again below */ }
    await new Promise(done => setTimeout(done, 2000));
  }
  return protocol.own;
}

function explain(restore: () => Promise<void>) {
  const box = document.createElement("div");
  box.role = "alertdialog";
  box.ariaLabel = "AskerDo panel";
  box.dataset.askerdoCannotConnect = "";
  box.className = "fixed inset-0 z-[9999] flex items-center justify-center overflow-auto bg-background p-6 text-foreground";
  const body = document.createElement("div");
  body.className = "flex max-w-md flex-col items-start gap-3 text-sm wrap-anywhere";
  const line = (tag: string, text: string, style = "") => {
    const part = document.createElement(tag);
    part.textContent = text;
    part.className = style;
    body.append(part);
    return part;
  };
  line("h1", "This AskerDo panel cannot work with the updated T3", "text-base font-semibold");
  line("p", "T3 changed how its screens talk to it. Your threads are safe. Use T3's own screens until you have a newer AskerDo package.");
  line("p", "Then run that package. T3 asks you once more to choose Trust and Use for the AskerDo folder.", "text-muted-foreground");
  const button = line("button", "Use T3's own screens", "min-h-9 rounded-md bg-[#7521e4] px-3 font-medium text-white hover:bg-[#6417c9]") as HTMLButtonElement;
  button.onclick = () => {
    button.disabled = true;
    restore().catch(() => {
      button.disabled = false;
      failed.textContent = "T3 did not switch. " + (onMac ? "In the menu bar at the top of the screen" : "Press Alt, then") + " choose View and Restore Bundled Frontend.";
    });
  };
  const failed = line("p", "");
  failed.role = "status";
  box.append(body);
  document.body.append(box);
  button.focus();
}

async function check() {
  const chosen = chosenFrontend();
  if (!chosen) return;
  let address: string | null | undefined;
  for (let tries = 0; !address && tries < 60; tries++) {
    address = chosen.address();
    if (!address) await new Promise(done => setTimeout(done, 2000));
  }
  if (address && await serverProtocol(address) !== protocol.own) explain(chosen.restore);
}

void check();
