<div align="center">

<img src=".github/assets/icon.png" width="128" height="128" alt="GitCrab icon" />

# GitCrab

**A small, fast desktop Git client built around the commit graph**

[한국어](README.md) · **English** · [简体中文](README.zh.md) · [日本語](README.ja.md)

[![Tauri](https://img.shields.io/badge/Tauri-2.12-24C8D8?logo=tauri&logoColor=white)](https://tauri.app)
[![React](https://img.shields.io/badge/React-19.3-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Rust](https://img.shields.io/badge/Rust-1.95-000000?logo=rust&logoColor=white)](https://www.rust-lang.org)
[![Vite](https://img.shields.io/badge/Vite-8.4-646CFF?logo=vite&logoColor=white)](https://vite.dev)
![Platform](https://img.shields.io/badge/platform-macOS%20(Apple%20Silicon%20%7C%20Intel)-lightgrey?logo=apple)

[Website](https://gitcrab.maeng.dev/en/) · [Download](#download) · [Features](#features) · [Development](#development) · [Shortcuts](#shortcuts)

<img src="site/assets/main-en.webp" alt="GitCrab main window with the commit graph, branch list and commit details" />

</div>

GitCrab is built with Tauri 2 (Rust) and React 19. The installer is about 5 MB and the installed app about 8 MB.

It does not reimplement Git in a library. It runs the `git` CLI installed on your computer, so the configuration, hooks and SSH setup you use in the terminal apply in the app too.

## Download

**[Get the latest version (Releases)](../../releases/latest)** — the `.dmg` file. From 0.1.14 it is a universal build that runs on both Apple Silicon and Intel Macs. Up to 0.1.13 it is for Apple Silicon only.

### Install from the terminal (recommended)

```sh
curl -fsSL https://raw.githubusercontent.com/maeng2418/GitCrab/main/install.sh | sh
```

This downloads the latest version and installs it in the Applications folder. Installed this way, the app does not need the `xattr` command. An existing copy is replaced with the latest version, so quit GitCrab first if it is running. You can read the script in [install.sh](install.sh).

### Install from the `.dmg`

1. Open the `.dmg` and drag GitCrab to the Applications folder. Don't run it from inside the `.dmg` window.
2. The app is not notarized by Apple, so macOS blocks it the first time. Run this once in a terminal:

   ```sh
   xattr -cr /Applications/GitCrab.app
   ```

3. Open GitCrab from the Applications folder.

If you open it before running the command, macOS may say "“GitCrab” is damaged and can't be opened." The file is not damaged: click **Cancel** and run step 2. Don't click "Move to Trash".

### Updates and requirements

From 0.1.2 the app tells you about new versions. It checks on launch and every six hours; when there is one, click "Update and restart" in the notice in the bottom-right corner and the app installs it and reopens. In Preferences > General > Updates you can check at once or turn the automatic check off. The install steps above are needed only the first time.

`git` must be installed. It has not been tried on a real Intel Mac yet.

Changes in each version are listed in [CHANGELOG.en.md](CHANGELOG.en.md).

## Screens

| Staging and diff | Profiles |
|---|---|
| <img src="site/assets/diff-en.webp" alt="Hunk diff and the staging panel" /> | <img src="site/assets/profiles-en.webp" alt="Author and GitHub account settings per profile" /> |
| Stage by file or by hunk and commit right away. | Switching between work and personal profiles changes the tabs, settings and author together. |

## Features

**Graph and history**

- Commit graph with branch lanes, author avatars, and branch and tag chips
- Show, hide and resize each column (branches/tags, graph, message, author, date, SHA)
- Older commits load as you scroll (2,000 at a time by default)
- Commit search (⌘F), Solo and Hide per branch

**Working tree and commits**

- Stage by file or by hunk, discard all changes
- Path or Tree file list, hunk or split diff. Dragging selects only code, and in split view only one side
- Edit commit messages (reword), interactive rebase
- Undo and Redo for most operations (⌘Z / ⌘⇧Z)

**Branches and remotes**

- Create, rename, delete, check out, merge, rebase, cherry-pick, revert, reset
- Fetch, Pull (merge, fast-forward only, rebase), Push, automatic fetch
- Connect a repository without a remote to a new GitHub repository or an existing URL
- Stash and pop, tags and annotated tags

**Repositories**

- Open several repositories in tabs, reopen a closed tab
- Clone from a URL, clone from the repository list of your GitHub account, create a new repository

**Profiles**

- Keep several profiles, such as work and personal, and switch between them
- Each profile has its own preferences, open tabs, recent repositories, SSH keys and GitHub account
- Switching writes the profile's author (`user.name` / `user.email`) and SSH key (`core.sshCommand`) to `~/.gitconfig`, so git in the terminal uses the same author and key

**GitHub: Pull Request · Issue · Actions**

When you open a GitHub repository, a GitHub area appears in the left panel. Selecting an item opens a list and a detail screen in place of the graph. Requests are sent with the GitHub account of the current profile.

- **Pull Request**: create, edit, close, merge (squash · merge · rebase). When it cannot be merged, the button is disabled and the reason is shown.
- **Review**: submit Approve, Request changes or Comment; code conversations grouped by review; reply, edit, delete and resolve; comment on diff lines; show only unresolved conversations
- **PR details**: search and pick reviewers, assignees and labels; diff per commit; check results; check out the PR branch
- **Issue**: create, edit, comment, close (completed / not planned), labels, assignees, milestone, lock conversation
- **Actions**: run `workflow_dispatch` workflows with inputs; job and step progress, logs, cancel, re-run
- Bodies and comments are rendered as Markdown, and task lists can be checked by clicking

**SSH and GitHub accounts**

- Generate SSH keys (Ed25519, RSA 4096), key list per profile, copy the public key
- Sign in to GitHub inside the app and register a new key on your GitHub account directly

**Other**

- Display language: 한국어, English, 简体中文, 日本語. It follows the system language by default; change it in Preferences → Appearance
- Dark, light and system themes; whole-window zoom
- External editor, terminal, and diff / merge tools
- Commit template, GPG / SSH commit signing settings

## Tech stack

| Part | Library | Version |
|---|---|---|
| App shell | [Tauri](https://tauri.app) | 2.12 (CLI 2.13) |
| Backend | Rust, serde | 1.95, 1.0 |
| UI | [React](https://react.dev) | 19.3 |
| Language | [TypeScript](https://www.typescriptlang.org) | 7.0 |
| Bundler | [Vite](https://vite.dev), `@vitejs/plugin-react` | 8.4, 6.3 |
| Tests | [Vitest](https://vitest.dev), `cargo test` | 5.1 |
| Package manager | [pnpm](https://pnpm.io) | 10.33 |

The frontend has only four runtime dependencies: `react`, `react-dom`, `@tauri-apps/api` and `@tauri-apps/plugin-dialog`. State management, virtual scrolling and graph drawing are written in the project, without external libraries.

## Requirements

- macOS and Xcode Command Line Tools (`xcode-select --install`)
- [Rust](https://rustup.rs) 1.95 or later
- Node.js and pnpm 10
- `git`
- [GitHub CLI](https://cli.github.com) `gh` — needed for the GitHub features (Pull Request · Issue · Actions, repository list, in-app sign-in, SSH key registration). All Git features work without it.

## Development

```sh
pnpm install
pnpm tauri dev
```

`pnpm tauri dev` starts the Vite dev server (port 1420) and opens the app window. Frontend changes apply on save; changing Rust code rebuilds the app.

| Command | What it does |
|---|---|
| `pnpm tauri dev` | Run the app in development mode |
| `pnpm typecheck` | TypeScript type check |
| `pnpm test` | Frontend unit tests (Vitest) |
| `cargo test` (in `src-tauri/`) | Backend tests. They run the real `git` in temporary repositories. |
| `pnpm tauri build --bundles app` | Build the release `.app` |
| `pnpm tauri icon src-tauri/icons/source/app-icon.png` | Regenerate icons of every size from the source image |

### Translations

UI text lives in `src/locales/`, one JSON file per namespace, with the four languages side by side in each entry. Messages worded by Rust (errors, action results, the menu) are in `src-tauri/src/locales.rs`.

```json
"prefs.language.label": { "ko": "언어", "en": "Language", "zh": "语言", "ja": "言語" }
```

Keys follow `<namespace>.<scope>.<role>[.<name>]`. The role list and the rules are in [src/locales/README.md](src/locales/README.md). A key that does not exist fails the type check; a malformed key, a missing language or an unused key fails `pnpm test` and `cargo test`.

## Build and install

```sh
pnpm tauri build --bundles app
cp -R src-tauri/target/release/bundle/macos/GitCrab.app /Applications/
```

Build the `.dmg` for distribution with `pnpm tauri build --bundles app,dmg`. The result is in `src-tauri/target/release/bundle/dmg/`.

On the Mac that built it, the app opens as is. It has been built and used only on macOS; Windows and Linux are not verified.

## Shortcuts

| Shortcut | Action |
|---|---|
| ⌘T / ⌘W / ⌘⇧T | New tab / Close tab / Reopen closed tab |
| ⌘O | Open repository |
| ⌘, | Preferences |
| ⌘J | Toggle the left panel |
| ⌘F / ⌘⌥F | Search commits / Filter branches |
| ⌘L | Fetch |
| ⌘B | Create branch |
| ⌘⇧S / ⌘⇧U | Stage all / Unstage all |
| ⌘Enter / ⌘⇧Enter | Commit / Stage all and commit |
| ⌘Z / ⌘⇧Z | Undo / Redo |
| Esc | Close the GitHub screen and return to the graph |
| ⌘+ / ⌘- / ⌘0 | Zoom in / Zoom out / Actual size |

## Project structure

```
src/                    React frontend
  App.tsx               Top-level shell for tabs, profiles and preferences
  RepoView.tsx          One repository tab (graph + panels)
  api.ts                Calls to Rust commands
  prefs.tsx             Preferences per profile
  profiles.ts           Profile list and switching
  github.ts             GitHub API calls and response types
  markdown.ts           GitHub Markdown parser (never executes HTML)
  i18n.tsx              Translation lookup (t, tn) and display language
  locales/              Text per language (one JSON per namespace), key rules
  components/           GraphView, StagingPanel, CommitPanel, Preferences …
  components/github/    Pull Request · Issue · Actions screens
  *.test.ts             Unit tests for pure logic
src-tauri/
  src/lib.rs            Tauri command registration, integration tests
  src/git.rs            Runs the git process (environment, SSH key)
  src/shell_env.rs      Reads the terminal's PATH and uses it for every external tool
  src/graph.rs          Commit graph lane layout
  src/actions.rs        Changing operations: checkout, merge, rebase …
  src/undo.rs           Undo / Redo history
  src/github.rs         GitHub sign-in (device flow); SSH key registration and GitHub API requests through the gh CLI
  src/ssh.rs            SSH key generation and listing
  src/i18n.rs           Backend message translation (t! macro)
  src/locales.rs        Backend message text
  icons/                App icons (source/app-icon.png is the original)
```

## Where data is stored

- **Profiles, preferences, tab list**: localStorage of the app's web view. Nothing is written inside your repositories.
- **Git settings**: author, signing, default branch and so on are written with `git config` to `~/.gitconfig` or the repository's `.git/config`.
- **SSH keys**: created with `ssh-keygen` under `~/.ssh`. Existing files are never overwritten.
- **GitHub token**: the app does not keep it in a file. It reads the token that the `gh` CLI stored in the macOS keychain and holds it in memory only while running.
- **GitHub data**: Pull Request, Issue and Actions content is not stored; it is read from GitHub each time you open it.
