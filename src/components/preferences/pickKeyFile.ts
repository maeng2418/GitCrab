import { homeDir, join } from "@tauri-apps/api/path";
import { open } from "@tauri-apps/plugin-dialog";

/** Asks for a file, starting in ~/.ssh. */
export async function pickKeyFile(title: string): Promise<string | null> {
  const ssh = await join(await homeDir(), ".ssh");
  const f = await open({ title, defaultPath: ssh, directory: false, multiple: false });
  return typeof f === "string" ? f : null;
}
