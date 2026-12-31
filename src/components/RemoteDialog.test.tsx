// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { api } from "../api";
import { setLanguage } from "../i18n";
import { RemoteDialog, suggestRepoName } from "./RemoteDialog";

vi.mock("../api", () => ({ api: { githubOwners: vi.fn(), addRemote: vi.fn(), createGithubRemote: vi.fn() } }));
const mocked = vi.mocked(api);

function setup(push = true) {
  const onDone = vi.fn();
  const qc = new QueryClient();
  render(
    <QueryClientProvider client={qc}>
      <RemoteDialog repo="/w/my app" account="me" push={push} onCancel={vi.fn()} onDone={onDone} />
    </QueryClientProvider>,
  );
  return onDone;
}

beforeEach(() => {
  setLanguage("en");
  vi.resetAllMocks();
  mocked.githubOwners.mockResolvedValue({ login: "me", orgs: ["acme"] });
});

it("suggests a name GitHub accepts", () => {
  expect(suggestRepoName("my app")).toBe("my-app");
  expect(suggestRepoName("설정")).toBe("");
});

it("creates a private repository under the account by default", async () => {
  const onDone = setup();
  const submit = screen.getByRole("button", { name: "Create and Push" });
  expect(submit).toBeDisabled();
  await waitFor(() => expect(submit).toBeEnabled());
  fireEvent.click(submit);
  await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  expect(mocked.createGithubRemote).toHaveBeenCalledExactlyOnceWith("/w/my app", "me", null, "my-app", true);
});

it("creates a public repository in an organisation, and refuses a bad name", async () => {
  setup(false);
  await screen.findByRole("option", { name: "acme" });
  fireEvent.change(screen.getByLabelText("Owner"), { target: { value: "acme" } });
  fireEvent.click(screen.getByLabelText("Private repository"));
  const submit = screen.getByRole("button", { name: "Create and connect" });
  fireEvent.change(screen.getByLabelText("Repository name"), { target: { value: "a/b" } });
  expect(submit).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Repository name"), { target: { value: "tools" } });
  fireEvent.click(submit);
  await waitFor(() => expect(mocked.createGithubRemote).toHaveBeenCalledExactlyOnceWith("/w/my app", "me", "acme", "tools", false));
});

it("connects a URL without a GitHub login, and stays open on failure", async () => {
  mocked.githubOwners.mockRejectedValue("not signed in");
  mocked.addRemote.mockRejectedValueOnce("bad url");
  const onDone = setup();
  await screen.findByText("not signed in");
  fireEvent.click(screen.getByRole("tab", { name: "Use an existing URL" }));
  fireEvent.change(screen.getByLabelText("URL"), { target: { value: " git@example.com:a/b.git " } });
  const submit = screen.getByRole("button", { name: "Connect and Push" });
  fireEvent.click(submit);
  await screen.findByText("bad url");
  expect(onDone).not.toHaveBeenCalled();
  fireEvent.click(submit);
  await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  expect(mocked.addRemote).toHaveBeenLastCalledWith("/w/my app", "git@example.com:a/b.git");
});
