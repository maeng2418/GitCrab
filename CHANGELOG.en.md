# Changelog

[한국어](CHANGELOG.md) · **English**

Changes that matter to users, by GitCrab version. The commit that bumps the version updates both the Korean and the English file.

## [0.1.16](https://github.com/maeng2418/GitCrab/releases/tag/v0.1.16) - 2026-12-31

### Added

- Connect a remote to a repository that has none. Create a new repository on GitHub or enter an existing URL, and it is added as origin. The + button next to Remote in the left panel opens it too.

### Changed

- Pushing a repository without a remote opens that dialog instead of showing an error, and the push continues once connected.

## [0.1.15](https://github.com/maeng2418/GitCrab/releases/tag/v0.1.15) - 2026-12-30

### Fixed

- Preferences > External Tools shows the name of the editor app you picked. RSCode and other VS Code-based editors were shown as "code", as if the choice had not been saved.

## [0.1.14](https://github.com/maeng2418/GitCrab/releases/tag/v0.1.14) - 2026-12-28

### Added

- One download runs on both Apple Silicon and Intel Macs.
- Cancel a fetch, pull, push or clone. A connection that stops responding ends by itself.

### Changed

- An error in one tab no longer takes the whole window down.
- Opening the rest of a very large diff no longer freezes the window.
- Typing a commit message stays quick with many changed files.
- Checking for changes in the background starts fewer git processes.

### Fixed

- Files with characters such as `[id]` in their name are staged on their own.
- An edited conflict is not staged when saving it failed.
- Lists from GitHub no longer stop at 100 entries.
- Two git operations can no longer run at the same time in one tab.
- Number fields in Preferences accept typing, and missing translations were added.
- Security hardening. Updating is recommended.

## [0.1.13](https://github.com/maeng2418/GitCrab/releases/tag/v0.1.13) - 2026-12-18

### Added

- Right-click menu for changed files: discard, ignore, stash, history, blame, open in an external app, create a patch, edit and delete.
- When a push is rejected because the remote has diverged, GitCrab offers a force push. It overwrites only the remote commit the dialog was shown for (`--force-with-lease`).
- Stashes appear in the graph, and a file stash can be given a name.
- Clicking a branch or tag chip lists every branch and tag of that commit; double-clicking one checks it out.

### Changed

- Push follows git's own settings for the remote and branch (`pushRemote`, `push.default` and others).

## [0.1.12](https://github.com/maeng2418/GitCrab/releases/tag/v0.1.12) - 2026-12-13

### Fixed

- Repositories with remote refs that have no slash in their name, such as `refs/remotes/pr-19`, open again. Branch counts and checkout are correct for them too.

## [0.1.11](https://github.com/maeng2418/GitCrab/releases/tag/v0.1.11) - 2026-12-12

### Added

- Merging a pull request fetches origin right away, even with auto-fetch off.
- Menus work with the arrow keys, Home/End and Enter.

### Fixed

- Refreshing the GitHub screens updates their lists, and each tab shows its own repository's data.
- Escape closes only the topmost dialog.
- One damaged saved profile no longer loses the others.
- The repository list in the clone dialog is no longer blank when reopened.

## [0.1.10](https://github.com/maeng2418/GitCrab/releases/tag/v0.1.10) - 2026-12-10

### Added

- Changed image files are shown before and after, side by side, up to 10 MB per side.

## [0.1.9](https://github.com/maeng2418/GitCrab/releases/tag/v0.1.9) - 2026-12-10

### Added

- Installed editors are detected and offered in a list. Browse… picks any app that is not listed.

### Fixed

- A missing or failing editor command is reported instead of doing nothing.

## [0.1.8](https://github.com/maeng2418/GitCrab/releases/tag/v0.1.8) - 2026-12-07

### Changed

- A stalled auto-fetch over HTTPS gives up after 20 seconds and tries again next time.
- Connection trouble is reported after five failures in a row. Access and repository errors are still reported after two.

### Fixed

- The warning that auto-fetch keeps failing no longer appears right after waking from sleep or changing VPN or Wi-Fi.
- Auto-fetches no longer overlap.

## [0.1.7](https://github.com/maeng2418/GitCrab/releases/tag/v0.1.7) - 2026-12-04

### Added

- Resolve conflicts in the app: take the current change, the incoming change or both for each conflict, or edit the file yourself.
- Until the file is staged, a resolution can be thrown away and the conflict restored.

### Fixed

- Clicking a conflicted file during a merge or rebase opens it.

## [0.1.6](https://github.com/maeng2418/GitCrab/releases/tag/v0.1.6) - 2026-12-03

### Added

- Syntax highlighting in diffs.
- Switch a diff between the changes only and the whole file. Whole file is the default.
- A strip beside the diff marks where the changes are. Click or drag it to scroll there.
- With writing to `~/.gitconfig` on, the profile's SSH key is written there too, so git in the terminal uses the same key.

### Changed

- The left panel is hidden while a diff is open.

### Fixed

- Wrapped lines in split view no longer run under the +/- sign.

## [0.1.5](https://github.com/maeng2418/GitCrab/releases/tag/v0.1.5) - 2026-12-03

### Added

- A button at the bottom right of the graph goes to the checked-out commit.

### Changed

- The chip of the checked-out branch is filled with colour.
- Path view shows the file name before its folder.

### Fixed

- The `GITHUB_TOKEN` notice in Preferences > Profile is styled again.

## [0.1.4](https://github.com/maeng2418/GitCrab/releases/tag/v0.1.4) - 2026-12-02

### Added

- Check for updates from Preferences > General, or turn the automatic check off.

### Fixed

- A checkbox in Preferences > General lines up with the other settings.

## [0.1.3](https://github.com/maeng2418/GitCrab/releases/tag/v0.1.3) - 2026-12-02

### Changed

- No feature changes. This release was made to check the in-app update.

## [0.1.2](https://github.com/maeng2418/GitCrab/releases/tag/v0.1.2) - 2026-12-02

### Added

- The app announces and installs new versions. It checks at launch and every 6 hours.
- Choose whether the profile's author is also written to `~/.gitconfig`.
- A notice when `GH_TOKEN` or `GITHUB_TOKEN` in the shell makes `gh` in the terminal use another account than the profile.

## [0.1.1](https://github.com/maeng2418/GitCrab/releases/tag/v0.1.1) - 2026-12-01

### Changed

- Started from Finder, the app uses `git`, `gh`, editors and other tools from the terminal's PATH.
- The whole app bundle is signed ad hoc.

### Fixed

- GitHub sign-in no longer hangs while preparing.
- A new SSH key shows up in the profile's list right away.

## [0.1.0](https://github.com/maeng2418/GitCrab/releases/tag/v0.1.0) - 2026-12-01

### Added

- First release: commit graph, staging and diffs, branches, stashes, interactive rebase, and tabs for several repositories.
- Profiles, each with its own author, SSH keys, GitHub account and preferences.
- GitHub pull requests, issues and Actions.
- Korean, English, Simplified Chinese and Japanese.
