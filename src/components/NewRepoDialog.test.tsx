// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { setLanguage } from "../i18n";
import { NewRepoDialog } from "./NewRepoDialog";

vi.mock("../api", () => ({
  api: { cloneRepo: vi.fn(), cancelClone: vi.fn(), initRepo: vi.fn(), githubRepos: vi.fn() },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

const PARENT = "/tmp/repos";

function setup(mode: "clone" | "create", onDone = vi.fn(), onCancel = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  render(<NewRepoDialog mode={mode} defaultParent={PARENT} onCancel={onCancel} onDone={onDone} />, { wrapper });
  return { onDone, onCancel, submit: () => fireEvent.submit(document.querySelector("form")!) };
}

beforeEach(() => {
  localStorage.clear();
  setLanguage("en");
  vi.clearAllMocks();
});

describe("NewRepoDialog create", () => {
  it("keeps submit disabled until a name is typed, then creates and reports the path", async () => {
    vi.mocked(api.initRepo).mockResolvedValue("/tmp/repos/proj");
    const { onDone, submit } = setup("create");
    const button = screen.getByRole("button", { name: "Create" });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Repository name"), { target: { value: "proj" } });
    expect(button).toBeEnabled();
    submit();
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("/tmp/repos/proj"));
    expect(api.initRepo).toHaveBeenCalledWith(PARENT, "proj", "main", true);
    expect(localStorage.getItem("gitcrab.newRepoDir")).toBe(PARENT);
  });

  it("focuses the repository name field", async () => {
    setup("create");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Repository name")));
  });

  it("passes the chosen branch and README flag through", async () => {
    vi.mocked(api.initRepo).mockResolvedValue("/tmp/repos/proj");
    const { submit } = setup("create");
    fireEvent.change(screen.getByLabelText("Repository name"), { target: { value: "proj" } });
    fireEvent.change(screen.getByLabelText("Default branch"), { target: { value: "trunk" } });
    fireEvent.click(screen.getByLabelText("Create the first commit with README.md"));
    submit();
    await waitFor(() => expect(api.initRepo).toHaveBeenCalledWith(PARENT, "proj", "trunk", false));
  });
});

describe("NewRepoDialog clone", () => {
  it("cancels a running clone and leaves the dialog usable", async () => {
    let fail: (reason: string) => void = () => {};
    vi.mocked(api.cloneRepo).mockReturnValue(new Promise((_, reject) => (fail = reject)));
    vi.mocked(api.cancelClone).mockResolvedValue(true);
    const { onCancel, submit } = setup("clone");
    fireEvent.change(screen.getByPlaceholderText(/git@github\.com/), { target: { value: "https://github.com/org/app.git" } });
    submit();
    await screen.findByText("Cloning…");
    fireEvent.click(screen.getByText("Cancel"));
    expect(api.cancelClone).toHaveBeenCalledWith(PARENT);
    expect(onCancel).not.toHaveBeenCalled();
    fail("Cancelled");
    await waitFor(() => expect(screen.getByRole("button", { name: "Clone" })).toBeEnabled());
    fireEvent.click(screen.getByText("Cancel"));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("derives the folder from the URL and clones with no explicit name", async () => {
    vi.mocked(api.cloneRepo).mockResolvedValue("/tmp/repos/stay-frontend");
    const { onDone, submit } = setup("clone");
    const button = screen.getByRole("button", { name: "Clone" });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText(/git@github\.com/), { target: { value: "https://github.com/org/stay-frontend.git" } });
    expect(button).toBeEnabled();
    expect(screen.getByTitle("/tmp/repos/stay-frontend")).toBeInTheDocument();
    submit();
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("/tmp/repos/stay-frontend"));
    expect(api.cloneRepo).toHaveBeenCalledWith("https://github.com/org/stay-frontend.git", PARENT, null, false);
  });

  it("lets a typed folder name override the derived one, with the shallow flag", async () => {
    vi.mocked(api.cloneRepo).mockResolvedValue("/tmp/repos/custom");
    const { submit } = setup("clone");
    fireEvent.change(screen.getByPlaceholderText(/git@github\.com/), { target: { value: "https://github.com/org/stay-frontend.git" } });
    fireEvent.change(screen.getByLabelText("Folder name"), { target: { value: "custom" } });
    fireEvent.click(screen.getByLabelText("Shallow clone (latest commit only)"));
    submit();
    await waitFor(() => expect(api.cloneRepo).toHaveBeenCalledWith("https://github.com/org/stay-frontend.git", PARENT, "custom", true));
  });

  it("shows the failure message and releases busy so the form can be retried", async () => {
    vi.mocked(api.cloneRepo).mockRejectedValue(new Error("Error: auth failed"));
    const { submit } = setup("clone");
    fireEvent.change(screen.getByPlaceholderText(/git@github\.com/), { target: { value: "https://github.com/org/x.git" } });
    submit();
    await waitFor(() => expect(screen.getByText("auth failed")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Clone" })).toBeEnabled();
    expect(api.cloneRepo).toHaveBeenCalledTimes(1);
    submit();
    await waitFor(() => expect(api.cloneRepo).toHaveBeenCalledTimes(2));
  });

  it("clears a stored error when the source tab changes", async () => {
    vi.mocked(api.cloneRepo).mockRejectedValue(new Error("Error: auth failed"));
    vi.mocked(api.githubRepos).mockResolvedValue({ login: "me", repos: [] });
    const { submit } = setup("clone");
    fireEvent.change(screen.getByPlaceholderText(/git@github\.com/), { target: { value: "https://github.com/org/x.git" } });
    submit();
    await waitFor(() => expect(screen.getByText("auth failed")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("tab", { name: "GitHub.com" }));
    expect(screen.queryByText("auth failed")).not.toBeInTheDocument();
  });

  it("focuses the URL field and closes on Escape", async () => {
    const { onCancel } = setup("clone");
    const url = screen.getByPlaceholderText(/git@github\.com/);
    await waitFor(() => expect(document.activeElement).toBe(url));
    fireEvent.keyDown(url, { key: "Escape" });
    await waitFor(() => expect(onCancel).toHaveBeenCalled());
  });

  it("closes only the repo list on the first Escape, then the dialog", async () => {
    vi.mocked(api.githubRepos).mockResolvedValue({
      login: "me",
      repos: [{ owner: "org", name: "picked", private: true, archived: false, url: "https://github.com/org/picked.git" }],
    });
    const { onCancel } = setup("clone");
    fireEvent.click(screen.getByRole("tab", { name: "GitHub.com" }));
    const combo = await screen.findByRole("combobox");
    await screen.findByRole("option", { name: /picked/ });
    await waitFor(() => expect(document.activeElement).toBe(combo));
    fireEvent.keyDown(combo, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("option", { name: /picked/ })).toBeNull());
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.keyDown(combo, { key: "Escape" });
    await waitFor(() => expect(onCancel).toHaveBeenCalled());
  });

  it("clones the repository picked from the GitHub list", async () => {
    vi.mocked(api.githubRepos).mockResolvedValue({
      login: "me",
      repos: [{ owner: "org", name: "picked", private: true, archived: false, url: "https://github.com/org/picked.git" }],
    });
    vi.mocked(api.cloneRepo).mockResolvedValue("/tmp/repos/picked");
    const { onDone, submit } = setup("clone");
    fireEvent.click(screen.getByRole("tab", { name: "GitHub.com" }));
    const combo = await screen.findByRole("combobox");
    fireEvent.change(combo, { target: { value: "picked" } });
    fireEvent.mouseDown(await screen.findByRole("option", { name: /picked/ }));
    submit();
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("/tmp/repos/picked"));
    expect(api.cloneRepo).toHaveBeenCalledWith("https://github.com/org/picked.git", PARENT, null, false);
  });
});

describe("NewRepoDialog repo list", () => {
  const MANY = Array.from({ length: 120 }, (_, i) => {
    const owner = i < 60 ? "alpha" : "beta";
    return { owner, name: `repo-${i}`, private: false, archived: false, url: `https://github.com/${owner}/repo-${i}.git` };
  });

  it("mounts only the visible window and re-windows on scroll", async () => {
    vi.mocked(api.githubRepos).mockResolvedValue({ login: "me", repos: MANY });
    setup("clone");
    fireEvent.click(screen.getByRole("tab", { name: "GitHub.com" }));
    const list = await screen.findByRole("listbox");
    // 122 rows (2 owner headings + 120 repos), 16 mounted at the top.
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(15));
    expect(screen.getByText("alpha")).toBeInTheDocument();
    fireEvent.scroll(list, { target: { scrollTop: 2800 } });
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(22));
    expect(screen.getByText("repo-92")).toBeInTheDocument();
    expect(screen.queryByText("repo-0")).toBeNull();
  });

  it("narrows a scrolled list back to the top when a search is typed", async () => {
    vi.mocked(api.githubRepos).mockResolvedValue({ login: "me", repos: MANY });
    setup("clone");
    fireEvent.click(screen.getByRole("tab", { name: "GitHub.com" }));
    const combo = await screen.findByRole("combobox");
    const list = await screen.findByRole("listbox");
    fireEvent.scroll(list, { target: { scrollTop: 2800 } });
    await waitFor(() => expect(screen.getByText("repo-92")).toBeInTheDocument());
    fireEvent.change(combo, { target: { value: "beta repo-119" } });
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(1));
    expect(screen.getByText("repo-119")).toBeInTheDocument();
    expect(screen.getByText("beta")).toBeInTheDocument();
    fireEvent.keyDown(combo, { key: "Enter" });
    expect(combo).toHaveValue("beta/repo-119");
  });

  it("shows the top of the list again after it was scrolled, closed and reopened", async () => {
    vi.mocked(api.githubRepos).mockResolvedValue({ login: "me", repos: MANY });
    setup("clone");
    fireEvent.click(screen.getByRole("tab", { name: "GitHub.com" }));
    const combo = await screen.findByRole("combobox");
    const list = await screen.findByRole("listbox");
    fireEvent.scroll(list, { target: { scrollTop: 2800 } });
    await waitFor(() => expect(screen.getByText("repo-92")).toBeInTheDocument());
    fireEvent.blur(combo);
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    fireEvent.focus(combo);
    const reopened = await screen.findByRole("listbox");
    expect(reopened.scrollTop).toBe(0);
    expect(screen.getAllByRole("option")[0].textContent).toContain("repo-0");
  });

  it("picks the arrow-highlighted repo on Enter", async () => {
    vi.mocked(api.githubRepos).mockResolvedValue({ login: "me", repos: MANY });
    vi.mocked(api.cloneRepo).mockResolvedValue("/tmp/repos/repo-1");
    const { onDone, submit } = setup("clone");
    fireEvent.click(screen.getByRole("tab", { name: "GitHub.com" }));
    const combo = await screen.findByRole("combobox");
    await screen.findByRole("option", { name: /repo-0/ });
    fireEvent.keyDown(combo, { key: "ArrowDown" });
    const selected = screen.getAllByRole("option").filter((o) => o.getAttribute("aria-selected") === "true");
    expect(selected).toHaveLength(1);
    expect(selected[0].textContent).toContain("repo-1");
    fireEvent.keyDown(combo, { key: "Enter" });
    expect(combo).toHaveValue("alpha/repo-1");
    submit();
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("/tmp/repos/repo-1"));
    expect(api.cloneRepo).toHaveBeenCalledWith("https://github.com/alpha/repo-1.git", PARENT, null, false);
  });
});
