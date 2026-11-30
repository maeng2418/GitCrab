import { describe, expect, it } from "vitest";
import { cloneFolderName, filterRepos } from "./NewRepoDialog";

const repo = (owner: string, name: string) => ({ owner, name, private: true, archived: false, url: `git@github.com:${owner}/${name}.git` });
const repos = [repo("nol", "ads-admin"), repo("nol", "stay-frontend"), repo("me", "dotfiles")];

describe("clone dialog helpers", () => {
  it("derives the folder name from a URL", () => {
    expect(cloneFolderName("git@github.com:org/stay-frontend.git")).toBe("stay-frontend");
    expect(cloneFolderName("https://github.com/org/repo/")).toBe("repo");
  });
  it("filters repositories by every term of owner/name", () => {
    expect(filterRepos(repos, "").length).toBe(3);
    expect(filterRepos(repos, "STAY").map((r) => r.name)).toEqual(["stay-frontend"]);
    expect(filterRepos(repos, "nol ads").map((r) => r.name)).toEqual(["ads-admin"]);
  });
  it("offers nothing once a URL is being typed", () => {
    expect(filterRepos(repos, "git@github.com:nol/ads")).toEqual([]);
    expect(filterRepos(repos, "https://github.com")).toEqual([]);
  });
});
