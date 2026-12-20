// Only the loopback preview needs the test devices and their Solana modules.
// Finish loading before the first invite or chooser can start the preview.
export let hardwarePreview;

export function hardwareSetupPreviewAvailable() {
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
  return local && new URL(location.href).searchParams.get("hardware") === "1"
    && !globalThis.zigsFileSetup && !globalThis.zigsPrivateSession;
}

export async function prepareHardwarePreview() {
  if (hardwareSetupPreviewAvailable()) hardwarePreview = await import("./app-hardware-setup.js");
}
