export interface RefLabel {
  name: string;
  fullName: string;
  kind: "local" | "remote" | "tag";
  isHead: boolean;
}

export interface GraphRow {
  sha: string;
  parents: string[];
  author: string;
  email: string;
  timestamp: number;
  subject: string;
  refs: RefLabel[];
  isWip: boolean;
  /** `stash@{n}` when the row is a stash entry. */
  stash?: number | null;
  column: number;
  color: number;
  /** Flat quads: from, to, top (1 = top half), color. */
  segments: number[];
}

export interface Graph {
  rows: GraphRow[];
  columns: number;
  head: string | null;
  branch: string | null;
  truncated: boolean;
}

export interface FileChange {
  path: string;
  origPath: string | null;
  /** M A D R C T U ? */
  status: string;
}

export type Operation = "merge" | "rebase" | "cherry-pick" | "revert";

export interface Status {
  staged: FileChange[];
  unstaged: FileChange[];
  conflicted: FileChange[];
  operation: Operation | null;
  operationMessage: string | null;
}

export interface DiffLine {
  kind: "context" | "add" | "del" | "meta";
  oldNo: number | null;
  newNo: number | null;
  text: string;
}

export interface Hunk {
  header: string;
  lines: DiffLine[];
}

export interface FileDiff {
  binary: boolean;
  hunks: Hunk[];
}

/** One commit in a file's history (File History). */
export interface FileCommit {
  sha: string;
  author: string;
  email: string;
  timestamp: number;
  subject: string;
}

/** One blamed line: the commit that last touched it, and the line's current text. */
export interface BlameLine {
  sha: string;
  author: string;
  authorTime: number;
  lineNo: number;
  text: string;
}

export interface CommitDetail {
  sha: string;
  parents: string[];
  author: string;
  email: string;
  authorTime: number;
  committer: string;
  commitTime: number;
  message: string;
  files: FileChange[];
}

/** What the center diff view is showing. */
export type DiffTarget = { kind: "working"; file: FileChange; staged: boolean } | { kind: "commit"; sha: string; file: FileChange };

export interface LocalBranch {
  name: string;
  sha: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  gone: boolean;
  isHead: boolean;
}

export interface RemoteBranch {
  name: string;
  remote: string;
  branch: string;
  sha: string;
}

export interface Tag {
  name: string;
  sha: string;
}

export interface Stash {
  index: number;
  sha: string;
  message: string;
}

export interface Refs {
  locals: LocalBranch[];
  remotes: RemoteBranch[];
  tags: Tag[];
  stashes: Stash[];
  remoteNames: string[];
}

/** Full ref names, e.g. "refs/heads/main". */
export interface Visibility {
  solo: string[];
  hidden: string[];
}

export type ResetMode = "soft" | "mixed" | "hard";
export type PullMode = "merge" | "ffOnly" | "rebase";

export type Action =
  | { type: "checkout"; target: string }
  | { type: "checkoutRemote"; remote: string; branch: string }
  | { type: "createBranch"; name: string; start: string; checkout: boolean }
  | { type: "renameBranch"; old: string; new: string }
  | { type: "deleteBranch"; name: string; force: boolean }
  | { type: "deleteRemoteBranch"; remote: string; branch: string }
  | { type: "merge"; target: string }
  | { type: "rebase"; onto: string }
  | { type: "interactiveRebase"; base: string; steps: RebaseStep[] }
  | { type: "cherryPick"; sha: string }
  | { type: "revert"; sha: string }
  | { type: "reset"; target: string; mode: ResetMode }
  | { type: "createTag"; name: string; target: string; message: string | null }
  | { type: "deleteTag"; name: string }
  /** `background`: the auto-fetch; gives up on a stalled connection instead of waiting for it. */
  | { type: "fetch"; prune: boolean; background?: boolean }
  | { type: "pull"; mode: PullMode }
  /** `force`: the offer from a rejected push, passed back unchanged once the user confirmed it. */
  | { type: "push"; force?: ForcePush }
  | { type: "stashSave"; message: string | null }
  | { type: "stashFiles"; paths: string[]; message: string | null }
  | { type: "stashApply"; index: number }
  | { type: "stashPop"; index: number }
  | { type: "stashDrop"; index: number }
  | { type: "continueOperation" }
  | { type: "abortOperation" }
  | { type: "discardAll" }
  | { type: "discardFile"; path: string; origPath: string | null };

/** What a force push overwrites: `target` on `remote`, as long as it still points at `expected`. */
export interface ForcePush {
  branch: string;
  remote: string;
  target: string;
  expected: string;
}

export interface Outcome {
  conflicts: boolean;
  message: string;
  /** The push was rejected because the remote diverged: offer this force push. */
  forcePush?: ForcePush;
  /** The push had nowhere to go: offer to connect a remote. */
  noRemote?: boolean;
}

export interface GitConfig {
  global: Record<string, string>;
  local: Record<string, string>;
}

/** Labels of the operations undo/redo would act on. */
export interface UndoState {
  undo: string | null;
  redo: string | null;
}

export type RebaseStepKind = "pick" | "reword" | "squash" | "fixup" | "drop";

export interface RebaseStep {
  kind: RebaseStepKind;
  sha: string;
  message: string | null;
}

export interface RebasePlan {
  commits: { sha: string; author: string; message: string }[];
  hasMerges: boolean;
  branch: string | null;
}

export interface Fingerprint {
  status: string;
  refs: string;
}

export interface RepoState {
  graph: Graph;
  status: Status;
  refs: Refs;
  undo: UndoState;
  fingerprint: Fingerprint;
}

export interface StatusState {
  status: Status;
  fingerprint: string;
}
