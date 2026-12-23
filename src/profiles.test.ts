import { describe, expect, it } from "vitest";
import { activeFirst, appAuthor, effectiveIdentity, identityChanges, identitySwitchError, initProfiles, missingIdentityFields, type Profile, sshPinChange } from "./profiles";
import { setLanguage } from "./i18n";

const fakeStore = (data: Record<string, string> = {}) => ({
  data,
  getItem: (k: string) => (k in data ? data[k] : null),
  setItem: (k: string, v: string) => void (data[k] = v),
  removeItem: (k: string) => void delete data[k],
});

const home: Profile = { id: "h", label: "개인", name: "Kim", email: "kim@home.example" };

describe("profiles", () => {
  it("creates a default profile on first run and moves existing data into it", () => {
    const store = fakeStore({ "gitcrab.prefs": '{"theme":"light","profiles":[]}', "gitcrab.tabs": '{"tabs":[1]}', "gitcrab.recent": '["/r"]' });
    const { profiles, activeId } = initProfiles(store, () => "p1");
    expect(profiles).toEqual([{ id: "p1", label: "기본 프로필", name: "", email: "" }]);
    expect(activeId).toBe("p1");
    expect(JSON.parse(store.data["gitcrab.prefs:p1"])).toEqual({ theme: "light" });
    expect(store.data["gitcrab.tabs:p1"]).toBe('{"tabs":[1]}');
    expect(store.data["gitcrab.recent:p1"]).toBe('["/r"]');
    expect("gitcrab.prefs" in store.data || "gitcrab.tabs" in store.data).toBe(false);
  });
  it("turns saved identities into profiles and keeps each one's SSH key", () => {
    const old = [
      { id: "w", label: "회사", name: "W", email: "w@corp.example", sshKey: "" },
      { id: "h", label: "개인", name: "H", email: "h@home.example", sshKey: "/k/id_home" },
    ];
    const store = fakeStore({ "gitcrab.prefs": JSON.stringify({ zoom: 1.1, profiles: old }), "gitcrab.tabs": "T" });
    const { profiles, activeId } = initProfiles(store);
    expect(profiles.map((p) => p.id)).toEqual(["w", "h"]);
    expect(activeId).toBe("w");
    expect(JSON.parse(store.data["gitcrab.prefs:w"])).toEqual({ zoom: 1.1 });
    expect(JSON.parse(store.data["gitcrab.prefs:h"])).toEqual({ zoom: 1.1, useSshAgent: false, sshPrivateKey: "/k/id_home" });
    expect(store.data["gitcrab.tabs:w"]).toBe("T");
    expect("gitcrab.tabs:h" in store.data).toBe(false);
  });
  it("keeps the saved list and falls back to the first profile when the active one is gone", () => {
    const store = fakeStore({ "gitcrab.profiles": JSON.stringify([home]), "gitcrab.activeProfile": "deleted" });
    expect(initProfiles(store)).toEqual({ profiles: [home], activeId: "h" });
  });
  it("keeps every salvageable profile when one entry is malformed", () => {
    const store = fakeStore({
      "gitcrab.profiles": JSON.stringify([home, { id: "w", label: "회사", name: null, email: "w@corp.example", github: null }]),
      "gitcrab.activeProfile": "w",
      "gitcrab.prefs:w": '{"zoom":1.2}',
    });
    const { profiles, activeId } = initProfiles(store, () => "fresh");
    expect(profiles.map((p) => p.id)).toEqual(["h", "w"]);
    expect(activeId).toBe("w");
    expect(profiles[1]).toEqual({ id: "w", label: "회사", name: "", email: "w@corp.example" });
    // No first-run reset: the profile's scoped keys stay reachable.
    expect(store.data["gitcrab.prefs:w"]).toBe('{"zoom":1.2}');
  });
  it("starts fresh only when no saved entry has a usable id", () => {
    const store = fakeStore({ "gitcrab.profiles": JSON.stringify([{ label: "no id" }, 42]) });
    const { profiles, activeId } = initProfiles(store, () => "p1");
    expect(profiles.map((p) => p.id)).toEqual(["p1"]);
    expect(activeId).toBe("p1");
  });
  it("writes only the author fields that differ and never blanks them", () => {
    expect(identityChanges(home, { "user.name": "Old", "user.email": "kim@home.example" })).toEqual([["user.name", "Kim"]]);
    expect(identityChanges({ ...home, name: " ", email: "" }, { "user.name": "Old" })).toEqual([]);
  });
  it("pins the profile's SSH key globally and takes its own pin away again", () => {
    const pin = (k: string) => `ssh -i '${k}' -o IdentitiesOnly=yes`;
    expect(sshPinChange("/k/home", {})).toBe(pin("/k/home"));
    expect(sshPinChange("/k/work", { "core.sshCommand": pin("/k/home") })).toBe(pin("/k/work"));
    expect(sshPinChange("/k/home", { "core.sshCommand": pin("/k/home") })).toBeUndefined();
    expect(sshPinChange(null, { "core.sshCommand": pin("/k/home") })).toBeNull();
    expect(sshPinChange(null, {})).toBeUndefined();
  });
  it("never touches a hand-written ssh command, and skips a path it cannot quote", () => {
    expect(sshPinChange("/k/home", { "core.sshCommand": "ssh -F ~/custom" })).toBeUndefined();
    expect(sshPinChange(null, { "core.sshCommand": "ssh -F ~/custom" })).toBeUndefined();
    expect(sshPinChange("/k/it's", {})).toBeUndefined();
  });
  it("lists the active profile first and keeps the rest in order", () => {
    const ids = (active: string) =>
      activeFirst(
        [
          { ...home, id: "a" },
          { ...home, id: "b" },
          { ...home, id: "c" },
        ],
        active,
      ).map((p) => p.id);
    expect(ids("c")).toEqual(["c", "a", "b"]);
    expect(ids("a")).toEqual(["a", "b", "c"]);
    expect(ids("gone")).toEqual(["a", "b", "c"]);
  });
  it("prefers local config over global", () => {
    const id = effectiveIdentity({ global: { "user.name": "G", "user.email": "g@x" }, local: { "user.email": "l@x" } });
    expect(id).toEqual({ name: "G", email: "l@x", local: true });
  });
  it("puts the author the app applies between local and global config", () => {
    const config = { global: { "user.name": "G", "user.email": "g@x" }, local: {} };
    expect(effectiveIdentity(config, { authorName: null, authorEmail: "p@x" })).toEqual({ name: "G", email: "p@x", local: false });
    expect(effectiveIdentity({ ...config, local: { "user.email": "l@x" } }, { authorName: "P", authorEmail: "p@x" })).toEqual({ name: "P", email: "l@x", local: true });
  });
  it("gives the app an author only when ~/.gitconfig does not carry the profile", () => {
    expect(appAuthor(home, true)).toEqual({ authorName: null, authorEmail: null });
    expect(appAuthor(home, false)).toEqual({ authorName: "Kim", authorEmail: "kim@home.example" });
    expect(appAuthor({ ...home, name: " " }, false)).toEqual({ authorName: null, authorEmail: "kim@home.example" });
    expect(appAuthor(null, false)).toEqual({ authorName: null, authorEmail: null });
  });
});

describe("profile identity completeness", () => {
  const complete: Profile = { id: "w", label: "회사", name: "W", email: "w@corp.example" };
  const noEmail: Profile = { ...complete, email: "  " };

  it("names the missing fields when sync is on, and nothing when it is off", () => {
    expect(missingIdentityFields(noEmail, true)).toEqual(["email"]);
    expect(missingIdentityFields({ ...complete, name: "", email: "" }, true)).toEqual(["name", "email"]);
    expect(missingIdentityFields(complete, true)).toEqual([]);
    // Sync off: an empty field falls back to the user's own config, the intended behavior.
    expect(missingIdentityFields(noEmail, false)).toEqual([]);
  });

  it("refuses the switch of an incomplete profile under sync, naming the field", () => {
    setLanguage("en");
    const err = identitySwitchError(noEmail, true);
    expect(err).toBeInstanceOf(Error);
    expect(err!.message).toMatch(/email/i);
    expect(identitySwitchError(complete, true)).toBeNull();
    expect(identitySwitchError(noEmail, false)).toBeNull();
  });

  it("a complete profile produces both global writes", () => {
    expect(identityChanges(complete, {})).toEqual([
      ["user.name", "W"],
      ["user.email", "w@corp.example"],
    ]);
  });

  it("the non-sync path hands the app the profile's author, unchanged", () => {
    expect(appAuthor(noEmail, false)).toEqual({ authorName: "W", authorEmail: null });
    expect(appAuthor(complete, true)).toEqual({ authorName: null, authorEmail: null });
  });
});
