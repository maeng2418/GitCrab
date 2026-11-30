import { api } from "./api";
import type { GitConfig } from "./types";

/** A saved git identity (e.g. work / personal) that can be applied to a repository or globally. */
export interface Profile {
  id: string;
  /** Shown in the switcher, e.g. "회사". */
  label: string;
  name: string;
  email: string;
  /** Optional private key; applied as core.sshCommand so pushes use the matching account. */
  sshKey: string;
}

export type ProfileScope = "local" | "global";

const MANAGED_SSH = /^ssh -i '.*' -o IdentitiesOnly=yes$/;

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** core.sshCommand that pins one key. */
export const sshCommandFor = (key: string) => `ssh -i ${quote(key.trim())} -o IdentitiesOnly=yes`;

/** True for values written by `sshCommandFor`; anything else is the user's own and is left alone. */
export const isManagedSshCommand = (value: string | undefined) => !!value && MANAGED_SSH.test(value);

/** Effective identity of a repository: local config wins over global. */
export function effectiveIdentity(config: GitConfig): { name: string; email: string; local: boolean } {
  const pick = (k: string) => config.local[k] ?? config.global[k] ?? "";
  return { name: pick("user.name"), email: pick("user.email"), local: "user.email" in config.local || "user.name" in config.local };
}

/** The profile whose email (and name) is in effect, if any. */
export function matchProfile(profiles: Profile[], identity: { name: string; email: string }): Profile | null {
  const email = identity.email.trim().toLowerCase();
  if (!email) return null;
  const same = profiles.filter((p) => p.email.trim().toLowerCase() === email);
  return same.find((p) => p.name.trim() === identity.name.trim()) ?? same[0] ?? null;
}

/** git config writes that switch `scope` to `profile`: [key, value | null (unset)]. */
export function profileChanges(profile: Profile, current: Record<string, string>): [string, string | null][] {
  const changes: [string, string | null][] = [
    ["user.name", profile.name.trim() || null],
    ["user.email", profile.email.trim() || null],
  ];
  if (profile.sshKey.trim()) changes.push(["core.sshCommand", sshCommandFor(profile.sshKey)]);
  // Switching to a profile without a key drops the previous profile's key, never a hand-written command.
  else if (isManagedSshCommand(current["core.sshCommand"])) changes.push(["core.sshCommand", null]);
  return changes;
}

export async function applyProfile(repo: string | null, scope: ProfileScope, profile: Profile): Promise<void> {
  const config = await api.gitConfig(repo);
  for (const [key, value] of profileChanges(profile, config[scope])) await api.setGitConfig(repo, scope, key, value);
  window.dispatchEvent(new Event(IDENTITY_EVENT));
}

/** Stops overriding the identity in this repository, so the global one applies again. */
export async function clearLocalIdentity(repo: string): Promise<void> {
  const config = await api.gitConfig(repo);
  await api.setGitConfig(repo, "local", "user.name", null);
  await api.setGitConfig(repo, "local", "user.email", null);
  if (isManagedSshCommand(config.local["core.sshCommand"])) await api.setGitConfig(repo, "local", "core.sshCommand", null);
  window.dispatchEvent(new Event(IDENTITY_EVENT));
}

/** Fired after the identity in git config changed, so views re-read it. */
export const IDENTITY_EVENT = "gitcrab:identity";

export const newProfileId = () => Math.random().toString(36).slice(2, 10);
