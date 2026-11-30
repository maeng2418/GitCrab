import { describe, expect, it } from "vitest";
import { effectiveIdentity, isManagedSshCommand, matchProfile, profileChanges, sshCommandFor, type Profile } from "./profiles";

const work: Profile = { id: "w", label: "회사", name: "Kim Work", email: "kim@corp.example", sshKey: "" };
const home: Profile = { id: "h", label: "개인", name: "Kim", email: "Kim@Home.example", sshKey: "/Users/k/.ssh/id_home" };

describe("profiles", () => {
  it("matches the effective identity by email, case-insensitively", () => {
    expect(matchProfile([work, home], { name: "Kim", email: "kim@home.example" })).toBe(home);
    expect(matchProfile([work, home], { name: "x", email: "nobody@example.com" })).toBeNull();
    expect(matchProfile([work, home], { name: "", email: "" })).toBeNull();
  });
  it("prefers local config over global", () => {
    const id = effectiveIdentity({ global: { "user.name": "G", "user.email": "g@x" }, local: { "user.email": "l@x" } });
    expect(id).toEqual({ name: "G", email: "l@x", local: true });
  });
  it("sets the identity and the profile key", () => {
    expect(profileChanges(home, {})).toEqual([
      ["user.name", "Kim"],
      ["user.email", "Kim@Home.example"],
      ["core.sshCommand", "ssh -i '/Users/k/.ssh/id_home' -o IdentitiesOnly=yes"],
    ]);
  });
  it("removes only a key it set itself", () => {
    expect(profileChanges(work, { "core.sshCommand": sshCommandFor("/k") })).toContainEqual(["core.sshCommand", null]);
    expect(profileChanges(work, { "core.sshCommand": "ssh -F ~/custom" }).some(([k]) => k === "core.sshCommand")).toBe(false);
    expect(isManagedSshCommand("ssh -F ~/custom")).toBe(false);
  });
});
