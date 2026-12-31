<div align="center">

<img src=".github/assets/icon.png" width="128" height="128" alt="GitCrab 图标" />

# GitCrab

**以提交图为中心的轻量、快速的桌面 Git 客户端**

[한국어](README.md) · [English](README.en.md) · **简体中文** · [日本語](README.ja.md)

[![Tauri](https://img.shields.io/badge/Tauri-2.12-24C8D8?logo=tauri&logoColor=white)](https://tauri.app)
[![React](https://img.shields.io/badge/React-19.3-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Rust](https://img.shields.io/badge/Rust-1.95-000000?logo=rust&logoColor=white)](https://www.rust-lang.org)
[![Vite](https://img.shields.io/badge/Vite-8.4-646CFF?logo=vite&logoColor=white)](https://vite.dev)
![Platform](https://img.shields.io/badge/platform-macOS%20(Apple%20Silicon%20%7C%20Intel)-lightgrey?logo=apple)

[网站](https://gitcrab.maeng.dev/zh/) · [下载](#下载) · [主要功能](#主要功能) · [开发](#开发) · [快捷键](#快捷键)

<img src="site/assets/main-zh.webp" alt="显示提交图、分支列表和提交详情的 GitCrab 主界面" />

</div>

GitCrab 使用 Tauri 2（Rust）和 React 19 构建。安装包约 5 MB，安装后的应用约 8 MB。

它没有用库重新实现 Git，而是直接运行本机安装的 `git` CLI。你在终端里使用的配置、钩子和 SSH 设置在应用中同样生效。

## 下载

**[获取最新版本 (Releases)](../../releases/latest)** — `.dmg` 文件。从 0.1.14 起为通用版本，可在 Apple Silicon 和 Intel Mac 上运行。0.1.13 及更早版本仅支持 Apple Silicon。

### 通过终端安装（推荐）

```sh
curl -fsSL https://raw.githubusercontent.com/maeng2418/GitCrab/main/install.sh | sh
```

该命令会下载最新版本并安装到“应用程序”文件夹。用这种方式安装，无需执行 `xattr` 命令。如果已安装，会替换为最新版本，因此请先退出正在运行的 GitCrab。脚本内容见 [install.sh](install.sh)。

### 通过 `.dmg` 安装

1. 打开 `.dmg`，把 GitCrab 拖到“应用程序”文件夹。不要直接在 `.dmg` 窗口中运行。
2. 应用没有经过 Apple 公证，首次运行时会被 macOS 拦截。在终端中执行一次下面的命令：

   ```sh
   xattr -cr /Applications/GitCrab.app
   ```

3. 从“应用程序”文件夹打开 GitCrab。

如果在执行命令前打开，macOS 可能提示““GitCrab”已损坏，无法打开”。文件并没有损坏：点击**取消**，然后执行第 2 步。不要点击“移到废纸篓”。

### 更新与要求

从 0.1.2 起，应用会提示新版本。它会在启动时以及每 6 小时检查一次；有新版本时，在右下角的通知中点击“更新并重新启动”，应用会安装并重新打开。在 偏好设置 > 通用 > 更新 中可以立即检查，或关闭自动检查。上面的安装步骤只需在第一次执行。

需要已安装 `git`。尚未在真实的 Intel Mac 上验证。

## 界面

| 暂存与 diff | 配置文件 |
|---|---|
| <img src="site/assets/diff-zh.webp" alt="按 hunk 显示的 diff 和暂存面板" /> | <img src="site/assets/profiles-zh.webp" alt="每个配置文件的作者和 GitHub 账号设置" /> |
| 按文件或按 hunk 暂存，然后直接提交。 | 在公司和个人配置文件之间切换时，标签页、设置和作者会一起切换。 |

## 主要功能

**提交图与历史**

- 带分支泳道、作者头像以及分支/标签标记的提交图
- 可分别显示、隐藏各列（分支/标签、图、消息、作者、日期、SHA）并调整宽度
- 滚动时继续加载更早的提交（默认每次 2,000 个）
- 提交搜索（⌘F），按分支 Solo / 隐藏

**工作区与提交**

- 按文件或按 hunk 暂存，丢弃全部更改
- Path / Tree 文件列表，hunk / split diff 视图。拖动时只选中代码，split 视图中只选中一侧
- 修改提交消息（reword），交互式变基
- 大多数操作支持撤销 / 重做（⌘Z / ⌘⇧Z）

**分支与远程**

- 创建、重命名、删除、检出、合并、变基、拣选、revert、reset
- Fetch / Pull（merge、仅 fast-forward、rebase）/ Push，自动 fetch
- 将没有 remote 的仓库连接到新建的 GitHub 仓库或已有 URL
- Stash 保存与 pop，标签和附注标签

**仓库**

- 用标签页打开多个仓库，重新打开已关闭的标签页
- 通过 URL Clone，从 GitHub 账号的仓库列表中选择并 Clone，创建新仓库

**配置文件**

- 可以建立多个配置文件（如公司、个人）并切换
- 每个配置文件分别保存偏好设置、打开的标签页、最近的仓库、SSH 密钥和 GitHub 账号
- 切换后，该配置文件的作者（`user.name` / `user.email`）和 SSH 密钥（`core.sshCommand`）会写入 `~/.gitconfig`，终端中的 git 也使用相同的作者和密钥

**GitHub：Pull Request · Issue · Actions**

打开 GitHub 仓库后，左侧面板会出现 GitHub 区域。点击其中的项目，会在提交图的位置打开列表和详情界面。请求使用当前配置文件的 GitHub 账号发送。

- **Pull Request**：创建、编辑、关闭、合并（squash · merge · rebase）。无法合并时按钮会禁用并显示原因。
- **审查**：提交批准 / 请求更改 / 评论，按审查分组的代码对话，回复、编辑、删除、解决对话，在 diff 行上评论，只看未解决的对话
- **PR 信息**：搜索并选择审查者、负责人和标签，按提交查看 diff，检查结果，检出 PR 分支
- **Issue**：创建、编辑、评论、关闭（已完成 / 不计划处理），标签、负责人、里程碑、锁定对话
- **Actions**：带输入值运行 `workflow_dispatch` 工作流，查看 Job 和 Step 进度、日志，取消，重新运行
- 正文和评论以 Markdown 显示，任务列表可以直接点击勾选

**SSH 与 GitHub 账号**

- 生成 SSH 密钥（Ed25519、RSA 4096），按配置文件列出密钥，复制公钥
- 在应用内登录 GitHub，并把生成的密钥直接添加到 GitHub 账号

**其他**

- 显示语言：한국어、English、简体中文、日本語。默认跟随系统语言，可在 偏好设置 → 界面设置 中更改
- 深色 / 浅色 / 跟随系统主题，整窗缩放
- 关联外部编辑器、终端、diff / merge 工具
- 提交模板，GPG / SSH 提交签名设置

## 技术栈

| 类别 | 库 | 版本 |
|---|---|---|
| 应用外壳 | [Tauri](https://tauri.app) | 2.12 (CLI 2.13) |
| 后端 | Rust、serde | 1.95、1.0 |
| UI | [React](https://react.dev) | 19.3 |
| 语言 | [TypeScript](https://www.typescriptlang.org) | 7.0 |
| 打包工具 | [Vite](https://vite.dev)、`@vitejs/plugin-react` | 8.4、6.3 |
| 测试 | [Vitest](https://vitest.dev)、`cargo test` | 5.1 |
| 包管理 | [pnpm](https://pnpm.io) | 10.33 |

前端的运行时依赖只有 `react`、`react-dom`、`@tauri-apps/api`、`@tauri-apps/plugin-dialog` 四个。状态管理、虚拟滚动和提交图绘制都在项目内实现，没有使用外部库。

## 环境要求

- macOS，Xcode Command Line Tools（`xcode-select --install`）
- [Rust](https://rustup.rs) 1.95 或更高版本
- Node.js 和 pnpm 10
- `git`
- [GitHub CLI](https://cli.github.com) `gh` — GitHub 功能（Pull Request · Issue · Actions、仓库列表、应用内登录、SSH 密钥注册）需要它。没有它，Git 功能仍可全部使用。

## 开发

```sh
pnpm install
pnpm tauri dev
```

`pnpm tauri dev` 会启动 Vite 开发服务器（端口 1420）并打开应用窗口。前端保存后立即生效，修改 Rust 代码后应用会重新构建。

| 命令 | 作用 |
|---|---|
| `pnpm tauri dev` | 以开发模式运行应用 |
| `pnpm typecheck` | TypeScript 类型检查 |
| `pnpm test` | 前端单元测试（Vitest） |
| `cargo test`（在 `src-tauri/` 中） | 后端测试。会在临时仓库中运行真实的 `git`。 |
| `pnpm tauri build --bundles app` | 构建发布版 `.app` |
| `pnpm tauri icon src-tauri/icons/source/app-icon.png` | 根据原图重新生成所有尺寸的图标 |

### 翻译

界面文字位于 `src/locales/`，每个命名空间一个 JSON 文件，每个条目并列写出四种语言。由 Rust 生成的消息（错误、操作结果、菜单）位于 `src-tauri/src/locales.rs`。

```json
"prefs.language.label": { "ko": "언어", "en": "Language", "zh": "语言", "ja": "言語" }
```

键的格式为 `<namespace>.<scope>.<role>[.<name>]`。角色列表和规则见 [src/locales/README.md](src/locales/README.md)。使用不存在的键会在类型检查时报错；格式错误、缺少某种语言或未被使用的键会在 `pnpm test` 和 `cargo test` 中报错。

## 构建与安装

```sh
pnpm tauri build --bundles app
cp -R src-tauri/target/release/bundle/macos/GitCrab.app /Applications/
```

用于分发的 `.dmg` 通过 `pnpm tauri build --bundles app,dmg` 生成，产物位于 `src-tauri/target/release/bundle/dmg/`。

在执行构建的 Mac 上，应用可以直接打开。目前只在 macOS 上构建和使用过，Windows 和 Linux 未经验证。

## 快捷键

| 快捷键 | 操作 |
|---|---|
| ⌘T / ⌘W / ⌘⇧T | 新建标签页 / 关闭标签页 / 重新打开已关闭的标签页 |
| ⌘O | 打开仓库 |
| ⌘, | 偏好设置 |
| ⌘J | 显示或隐藏左侧面板 |
| ⌘F / ⌘⌥F | 搜索提交 / 筛选分支 |
| ⌘L | Fetch |
| ⌘B | 创建分支 |
| ⌘⇧S / ⌘⇧U | 全部暂存 / 全部取消暂存 |
| ⌘Enter / ⌘⇧Enter | 提交 / 全部暂存后提交 |
| ⌘Z / ⌘⇧Z | 撤销 / 重做 |
| Esc | 关闭 GitHub 界面并返回提交图 |
| ⌘+ / ⌘- / ⌘0 | 放大 / 缩小 / 实际大小 |

## 项目结构

```
src/                    React 前端
  App.tsx               组合标签页、配置文件和偏好设置的顶层外壳
  RepoView.tsx          单个仓库标签页（提交图 + 面板）
  api.ts                对 Rust 命令的调用
  prefs.tsx             每个配置文件的偏好设置
  profiles.ts           配置文件列表与切换
  github.ts             GitHub API 调用和响应类型
  markdown.ts           GitHub Markdown 解析器（不执行 HTML）
  i18n.tsx              翻译查找（t、tn）和显示语言
  locales/              各语言文字（每个命名空间一个 JSON）、键规则文档
  components/           GraphView、StagingPanel、CommitPanel、Preferences …
  components/github/    Pull Request · Issue · Actions 界面
  *.test.ts             纯逻辑的单元测试
src-tauri/
  src/lib.rs            Tauri 命令注册、集成测试
  src/git.rs            运行 git 进程（环境变量、指定 SSH 密钥）
  src/shell_env.rs      读取终端的 PATH，用于所有外部工具
  src/graph.rs          提交图泳道计算
  src/actions.rs        checkout、merge、rebase 等变更操作
  src/undo.rs           Undo / Redo 记录
  src/github.rs         GitHub 登录（设备授权），通过 gh CLI 注册 SSH 密钥、发送 GitHub API 请求
  src/ssh.rs            SSH 密钥的生成与列表
  src/i18n.rs           后端消息翻译（t! 宏）
  src/locales.rs        后端消息文字
  icons/                应用图标（source/app-icon.png 为原图）
```

## 数据存储位置

- **配置文件、偏好设置、标签页列表**：应用 WebView 的 localStorage。不会向仓库内写入任何内容。
- **Git 设置**：作者、签名、默认分支等通过 `git config` 写入 `~/.gitconfig` 或仓库的 `.git/config`。
- **SSH 密钥**：用 `ssh-keygen` 创建在 `~/.ssh` 下。不会覆盖已有文件。
- **GitHub 令牌**：应用不会把它保存为文件。它读取 `gh` CLI 存在 macOS 钥匙串中的令牌，只在运行期间保留在内存中。
- **GitHub 数据**：Pull Request、Issue、Actions 的内容不会保存，每次打开时都从 GitHub 读取。
