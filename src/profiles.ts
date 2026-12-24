import { useMemo, useSyncExternalStore } from "react";
import { api } from "./api";
import type { GitConfig } from "./types";
import { lookup, resolveLanguage, t } from "./i18n";
import { ProfileSchema } from "./schemas";

/**
 * An app profile (e.g. work / personal). Each profile has its own preferences, open tabs and
 * recent repositories; switching to one also writes its author to the global git config.
 */
export interface Profile {
  id: string;
  /** Shown in the switcher, e.g. "회사". */
  label: string;
  name: string;
  email: string;
  /** GitHub login whose repositories the Clone dialog lists; empty = the account `gh` is using. */
  github?: string;
}

type KeyValueStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const LIST_KEY = "gitcrab.profiles";
const ACTIVE_KEY = "gitcrab.activeProfile";
/** App-wide: whether the active profile's author is also written to ~/.gitconfig. */
const SYNC_KEY = "gitcrab.syncGitConfig";
/** Storage keys kept separately per profile, as `<key>:<profile id>`. */
const SCOPED_KEYS = ["gitcrab.prefs", "gitcrab.tabs", "gitcrab.recent", "gitcrab.githubRepos"];

export const newProfileId = () => Math.random().toString(36).slice(2, 10);

const parse = (raw: string | null): unknown => {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

/**
 * Reads the profile list, creating it on first run. Data saved before profiles had their own
 * preferences (un-suffixed keys) moves to the first profile, so nothing is lost.
 */
export function initProfiles(
  store: KeyValueStore,
  makeId: () => string = newProfileId,
  defaultLabel: string = lookup("profile.default.label", "ko"),
): { profiles: Profile[]; activeId: string } {
  const raw = parse(store.getItem(LIST_KEY));
  if (Array.isArray(raw) && raw.length > 0) {
    // Validate per entry: one malformed profile must not wipe the whole list and orphan every
    // profile's scoped keys. An entry with a usable id survives with its missing fields blanked.
    const profiles: Profile[] = [];
    for (const entry of raw) {
      const parsed = ProfileSchema.safeParse(entry);
      if (parsed.success) {
        profiles.push(parsed.data);
        continue;
      }
      const e = entry as Record<string, unknown> | null;
      if (e && typeof e.id === "string") {
        const text = (v: unknown) => (typeof v === "string" ? v : "");
        profiles.push({ id: e.id, label: text(e.label), name: text(e.name), email: text(e.email), ...(typeof e.github === "string" ? { github: e.github } : {}) });
      }
    }
    if (profiles.length > 0) {
      const active = store.getItem(ACTIVE_KEY);
      return { profiles, activeId: profiles.some((p) => p.id === active) ? active! : profiles[0].id };
    }
  }

  const { profiles: old, ...legacyPrefs } = (parse(store.getItem("gitcrab.prefs")) ?? {}) as Record<string, unknown>;
  const identities = Array.isArray(old) ? (old as (Profile & { sshKey?: string })[]) : [];
  const profiles: Profile[] = identities.length
    ? identities.map((p) => ({ id: p.id, label: p.label, name: p.name, email: p.email }))
    : [{ id: makeId(), label: defaultLabel, name: "", email: "" }];
  const activeId = profiles[0].id;

  for (const key of SCOPED_KEYS) {
    const value = store.getItem(key);
    if (key !== "gitcrab.prefs" && key !== "gitcrab.githubRepos" && value !== null) store.setItem(`${key}:${activeId}`, value);
    store.removeItem(key);
  }
  profiles.forEach((p, i) => {
    // A key that was attached to the identity becomes that profile's SSH preference.
    const key = identities[i]?.sshKey?.trim();
    store.setItem(`gitcrab.prefs:${p.id}`, JSON.stringify(key ? { ...legacyPrefs, useSshAgent: false, sshPrivateKey: key } : legacyPrefs));
  });
  store.setItem(LIST_KEY, JSON.stringify(profiles));
  store.setItem(ACTIVE_KEY, activeId);
  return { profiles, activeId };
}

// No storage outside the web view (unit tests): one unnamed profile, plain keys.
const storage: KeyValueStore | null = typeof localStorage === "undefined" ? null : localStorage;
// This runs before any profile's language preference can be read, so the first profile is named in the system language.
const initial = storage ? initProfiles(storage, newProfileId, lookup("profile.default.label", resolveLanguage("system"))) : { profiles: [], activeId: "" };

/** Fixed for the life of the page: switching profile reloads the window. */
export const ACTIVE_PROFILE_ID = initial.activeId;

/** Storage key for data that belongs to the active profile. */
export const profileKey = (base: string) => (ACTIVE_PROFILE_ID ? `${base}:${ACTIVE_PROFILE_ID}` : base);

let list: Profile[] = initial.profiles;
const listeners = new Set<() => void>();

function setList(next: Profile[]) {
  list = next;
  storage?.setItem(LIST_KEY, JSON.stringify(next));
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

/** `profiles` with the active one moved to the front. */
export const activeFirst = (profiles: Profile[], activeId: string) => [...profiles.filter((p) => p.id === activeId), ...profiles.filter((p) => p.id !== activeId)];

// On unless turned off: it is what the app always did before the choice existed.
let syncGitConfig = storage?.getItem(SYNC_KEY) !== "false";

export function useProfiles(): { profiles: Profile[]; active: Profile | null; syncGitConfig: boolean } {
  const saved = useSyncExternalStore(subscribe, () => list);
  const sync = useSyncExternalStore(subscribe, () => syncGitConfig);
  // The profile in use is listed first; the others keep their saved order.
  const profiles = useMemo(() => activeFirst(saved, ACTIVE_PROFILE_ID), [saved]);
  return { profiles, active: profiles.find((p) => p.id === ACTIVE_PROFILE_ID) ?? null, syncGitConfig: sync };
}

/**
 * Chooses where the active profile's author applies. On: it is written to ~/.gitconfig, so every
 * tool commits as it. Off: ~/.gitconfig is left alone and only git run by the app uses it.
 */
export async function setSyncGitConfig(on: boolean): Promise<void> {
  const active = list.find((p) => p.id === ACTIVE_PROFILE_ID);
  // Turning sync on with an incomplete active profile would write a partial identity: refuse
  // before changing anything, naming the missing fields.
  if (on && active) {
    const err = identitySwitchError(active, true);
    if (err) throw err;
  }
  syncGitConfig = on;
  storage?.setItem(SYNC_KEY, String(on));
  listeners.forEach((l) => l());
  if (on && active) await writeGlobalIdentity(active);
}

/** The author git run by the app is given directly; null fields when ~/.gitconfig carries it instead. */
export const appAuthor = (profile: Profile | null, sync: boolean): { authorName: string | null; authorEmail: string | null } => ({
  authorName: (!sync && profile?.name.trim()) || null,
  authorEmail: (!sync && profile?.email.trim()) || null,
});

/** Asks stores with pending debounced writes (preferences) to save now. */
export const FLUSH_EVENT = "gitcrab:flush";
/** Fired after the identity in git config changed, so views re-read it. */
export const IDENTITY_EVENT = "gitcrab:identity";

const MANAGED_SSH = /^ssh -i '.*' -o IdentitiesOnly=yes$/;

/** True for a key-pinning core.sshCommand written by GitCrab. */
export const isManagedSshCommand = (value: string | undefined) => !!value && MANAGED_SSH.test(value);

/**
 * The global core.sshCommand write that makes git outside the app (the terminal, editors) use the
 * profile's SSH key: the value to set, null to unset, or undefined when nothing has to change.
 * `key` is the key the profile pins, or null when it uses the SSH agent or ~/.gitconfig is not
 * synced. A command the user wrote by hand is never replaced or removed.
 */
export function sshPinChange(key: string | null, global: Record<string, string>): string | null | undefined {
  const current = global["core.sshCommand"];
  if (current && !isManagedSshCommand(current)) return undefined;
  // The backend accepts only a plainly quoted path.
  const want = key && !/['\n\0]/.test(key) ? `ssh -i '${key}' -o IdentitiesOnly=yes` : null;
  return want === (current ?? null) ? undefined : want;
}

/** Applies `sshPinChange` to ~/.gitconfig. */
export async function writeGlobalSshKey(key: string | null): Promise<void> {
  const change = sshPinChange(key, (await api.gitConfig(null)).global);
  if (change !== undefined) await api.setGitConfig(null, "global", "core.sshCommand", change);
}

/** With ~/.gitconfig sync on, both author fields are required before a profile can become active:
 * an empty field would silently keep the previous profile's value, committing with one profile's
 * name and another's email. With sync off an empty field falls back to the user's own config —
 * the intended behavior — so nothing is missing. */
export function missingIdentityFields(profile: Profile, sync: boolean): ("name" | "email")[] {
  if (!sync) return [];
  const missing: ("name" | "email")[] = [];
  if (!profile.name.trim()) missing.push("name");
  if (!profile.email.trim()) missing.push("email");
  return missing;
}

/** The refusal for an incomplete profile under sync, naming the missing fields; null when fine. */
export function identitySwitchError(profile: Profile, sync: boolean): Error | null {
  const missing = missingIdentityFields(profile, sync);
  if (missing.length === 0) return null;
  const fields = missing.map((k) => t(k === "name" ? "prefs.profiles.label.authorName" : "prefs.profiles.label.email")).join(", ");
  return new Error(t("profile.switch.error.incomplete", { fields }));
}

/** Global git config writes that make `profile` the author: [key, value | null (unset)]. Empty fields are left as they are. */
export function identityChanges(profile: Profile, global: Record<string, string>): [string, string | null][] {
  const changes: [string, string | null][] = [];
  if (profile.name.trim() && profile.name.trim() !== global["user.name"]) changes.push(["user.name", profile.name.trim()]);
  if (profile.email.trim() && profile.email.trim() !== global["user.email"]) changes.push(["user.email", profile.email.trim()]);
  return changes;
}

/** Writes the profile's author to ~/.gitconfig. */
export async function writeGlobalIdentity(profile: Profile): Promise<void> {
  const config = await api.gitConfig(null);
  // One at a time: two `git config` runs on the same file would fight over its lock.
  // oxlint-disable-next-line no-await-in-loop
  for (const [key, value] of identityChanges(profile, config.global)) await api.setGitConfig(null, "global", key, value);
  window.dispatchEvent(new Event(IDENTITY_EVENT));
}

/** True when ~/.gitconfig already carries this profile's author. */
export const identityApplied = (profile: Profile, config: GitConfig) => identityChanges(profile, config.global).length === 0;

/** Makes `id` the active profile: updates ~/.gitconfig, then reloads into that profile's tabs and preferences. */
export async function switchProfile(id: string): Promise<void> {
  const target = list.find((p) => p.id === id);
  if (!target || id === ACTIVE_PROFILE_ID) return;
  const err = identitySwitchError(target, syncGitConfig);
  if (err) throw err;
  window.dispatchEvent(new Event(FLUSH_EVENT));
  if (syncGitConfig) await writeGlobalIdentity(target);
  storage?.setItem(ACTIVE_KEY, id);
  window.location.reload();
}

/** Adds a profile that starts with the active profile's preferences and no open tabs. */
export function addProfile(fields: Partial<Omit<Profile, "id">> = {}): Profile {
  window.dispatchEvent(new Event(FLUSH_EVENT));
  const profile: Profile = { id: newProfileId(), label: "", name: "", email: "", ...fields };
  const prefs = storage?.getItem(profileKey("gitcrab.prefs"));
  if (prefs) storage?.setItem(`gitcrab.prefs:${profile.id}`, prefs);
  setList([...list, profile]);
  return profile;
}

export function updateProfile(id: string, patch: Partial<Omit<Profile, "id">>) {
  setList(list.map((p) => (p.id === id ? { ...p, ...patch } : p)));
}

/** Deletes a profile with its saved tabs and preferences. The active profile cannot be removed. */
export function removeProfile(id: string) {
  if (id === ACTIVE_PROFILE_ID) return;
  for (const key of SCOPED_KEYS) storage?.removeItem(`${key}:${id}`);
  setList(list.filter((p) => p.id !== id));
}

/**
 * Effective identity of a repository: local config wins over global. `appAuthor` is the profile
 * author the app applies itself (see `appAuthor`); it stands in for the global one.
 */
export function effectiveIdentity(config: GitConfig, author?: { authorName: string | null; authorEmail: string | null }): { name: string; email: string; local: boolean } {
  const applied: Record<string, string | null | undefined> = { "user.name": author?.authorName, "user.email": author?.authorEmail };
  const pick = (k: string) => config.local[k] ?? applied[k] ?? config.global[k] ?? "";
  return { name: pick("user.name"), email: pick("user.email"), local: "user.email" in config.local || "user.name" in config.local };
}

/** Stops overriding the identity in this repository, so the profile's author applies again. */
export async function clearLocalIdentity(repo: string): Promise<void> {
  const config = await api.gitConfig(repo);
  await api.setGitConfig(repo, "local", "user.name", null);
  await api.setGitConfig(repo, "local", "user.email", null);
  if (isManagedSshCommand(config.local["core.sshCommand"])) await api.setGitConfig(repo, "local", "core.sshCommand", null);
  window.dispatchEvent(new Event(IDENTITY_EVENT));
}
