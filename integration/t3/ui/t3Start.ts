// What AskerDo takes from T3 before any of its screens stand. Apart from t3Parts.ts and t3Data.ts, so that starting T3
// loads none of the chat.
import { ORCHESTRATION_PROTOCOL_VERSION } from "@t3tools/contracts/environment";
import { PRIMARY_LOCAL_ENVIRONMENT_ID } from "@t3tools/contracts/ipc";

// The number these screens speak. T3's client reads a missing one as 1.
export const protocol = { own: ORCHESTRATION_PROTOCOL_VERSION, read: (body: { orchestrationProtocolVersion?: unknown }) => Number(body.orchestrationProtocolVersion ?? 1) };

// The way back to T3's own screens and the address of this PC's server, or nothing outside T3's desktop app.
export function chosenFrontend() {
  const bridge = window.desktopBridge;
  if (!bridge?.isCustomFrontend?.() || !bridge.restoreBundledFrontend) return;
  return { restore: bridge.restoreBundledFrontend,
    address: () => bridge.getLocalEnvironmentBootstraps().find(local => local.id === PRIMARY_LOCAL_ENVIRONMENT_ID)?.httpBaseUrl };
}
