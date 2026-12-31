<div align="center">

<img src=".github/assets/icon.png" width="128" height="128" alt="GitCrab のアイコン" />

# GitCrab

**コミットグラフを中心に使う、軽くて速いデスクトップ Git クライアント**

[한국어](README.md) · [English](README.en.md) · [简体中文](README.zh.md) · **日本語**

[![Tauri](https://img.shields.io/badge/Tauri-2.12-24C8D8?logo=tauri&logoColor=white)](https://tauri.app)
[![React](https://img.shields.io/badge/React-19.3-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Rust](https://img.shields.io/badge/Rust-1.95-000000?logo=rust&logoColor=white)](https://www.rust-lang.org)
[![Vite](https://img.shields.io/badge/Vite-8.4-646CFF?logo=vite&logoColor=white)](https://vite.dev)
![Platform](https://img.shields.io/badge/platform-macOS%20(Apple%20Silicon%20%7C%20Intel)-lightgrey?logo=apple)

[ウェブサイト](https://gitcrab.maeng.dev/ja/) · [ダウンロード](#ダウンロード) · [主な機能](#主な機能) · [開発](#開発) · [ショートカット](#ショートカット)

<img src="site/assets/main-ja.webp" alt="コミットグラフ、ブランチ一覧、コミット詳細が見える GitCrab のメイン画面" />

</div>

GitCrab は Tauri 2（Rust）と React 19 で作られています。インストーラーは約 5 MB、インストール後のアプリは約 8 MB です。

Git の動作をライブラリで実装し直さず、このコンピューターにインストールされている `git` CLI をそのまま実行します。ターミナルで使っている設定、フック、SSH 構成がアプリでも同じように適用されます。

## ダウンロード

**[最新バージョンを入手 (Releases)](../../releases/latest)** — `.dmg` ファイル。0.1.14 からユニバーサルビルドになり、Apple Silicon と Intel のどちらの Mac でも動作します。0.1.13 までは Apple Silicon 専用です。

### ターミナルからインストール（推奨）

```sh
curl -fsSL https://raw.githubusercontent.com/maeng2418/GitCrab/main/install.sh | sh
```

最新バージョンをダウンロードし、Applications フォルダーにインストールします。この方法では `xattr` コマンドは不要です。インストール済みの場合は最新バージョンに置き換えるため、起動中の GitCrab は先に終了してください。スクリプトの内容は [install.sh](install.sh) で確認できます。

### `.dmg` からインストール

1. `.dmg` を開き、GitCrab を Applications フォルダーにドラッグします。`.dmg` のウインドウ内から直接起動しないでください。
2. アプリは Apple の公証を受けていないため、初回起動時に macOS がブロックします。ターミナルで次のコマンドを一度実行します。

   ```sh
   xattr -cr /Applications/GitCrab.app
   ```

3. Applications フォルダーから GitCrab を開きます。

コマンドを実行する前に開くと「“GitCrab”は壊れているため開けません」と表示されることがあります。ファイルは壊れていません。**キャンセル**を押して手順 2 を実行してください。「ゴミ箱に入れる」は押さないでください。

### アップデートと必要なもの

0.1.2 以降は、アプリが新しいバージョンを知らせます。起動時と 6 時間ごとに確認し、新しいバージョンがあると右下に通知が表示されます。「更新して再起動」を押すと、インストールして開き直します。環境設定 > 一般 > アップデートで、すぐに確認したり自動確認をオフにしたりできます。上のインストール手順が必要なのは最初の一度だけです。

`git` がインストールされている必要があります。Intel Mac の実機ではまだ確認していません。

## 画面

| ステージングと diff | プロファイル |
|---|---|
| <img src="site/assets/diff-ja.webp" alt="hunk 単位の diff とステージングパネル" /> | <img src="site/assets/profiles-ja.webp" alt="プロファイルごとの作成者と GitHub アカウントの設定" /> |
| ファイル単位・hunk 単位でステージし、そのままコミットします。 | 会社用と個人用のプロファイルを切り替えると、タブ、設定、作成者が一緒に切り替わります。 |

## 主な機能

**グラフと履歴**

- ブランチレーン、作成者アバター、ブランチ/タグのチップがあるコミットグラフ
- 列（ブランチ/タグ、グラフ、メッセージ、作成者、日付、SHA）ごとの表示切り替えと幅の調整
- スクロールすると以前のコミットを続けて読み込み（既定で 2,000 件ずつ）
- コミット検索（⌘F）、ブランチごとの Solo / 非表示

**作業ツリーとコミット**

- ファイル単位・hunk 単位のステージ、変更をすべて破棄
- Path / Tree のファイル一覧、hunk / split の diff 表示。ドラッグするとコードだけが選択され、split では片側だけが選択されます
- コミットメッセージの修正（reword）、インタラクティブリベース
- ほとんどの操作を取り消す / やり直す（⌘Z / ⌘⇧Z）

**ブランチとリモート**

- ブランチの作成、名前変更、削除、チェックアウト、マージ、リベース、チェリーピック、revert、reset
- Fetch / Pull（merge、fast-forward のみ、rebase）/ Push、自動 fetch
- remote のないリポジトリを、新規作成した GitHub リポジトリまたは既存の URL に接続
- Stash の保存と pop、タグと注釈付きタグ

**リポジトリ**

- 複数のリポジトリをタブで開く、閉じたタブを開き直す
- URL から Clone、GitHub アカウントのリポジトリ一覧から選んで Clone、新しいリポジトリの作成

**プロファイル**

- 会社用・個人用のように複数のプロファイルを持ち、切り替えられます
- プロファイルごとに環境設定、開いているタブ、最近のリポジトリ、SSH 鍵、GitHub アカウントを別々に保存します
- 切り替えると、そのプロファイルの作成者（`user.name` / `user.email`）と SSH 鍵（`core.sshCommand`）が `~/.gitconfig` に書き込まれ、ターミナルの git も同じ作成者と鍵を使います

**GitHub: Pull Request · Issue · Actions**

GitHub のリポジトリを開くと、左パネルに GitHub の領域が表示されます。項目を選ぶと、グラフの位置に一覧と詳細画面が開きます。リクエストは現在のプロファイルの GitHub アカウントで送信されます。

- **Pull Request**: 作成、編集、クローズ、マージ（squash · merge · rebase）。マージできないときはボタンが無効になり、理由が表示されます。
- **レビュー**: 承認 / 変更をリクエスト / コメントの送信、レビューごとにまとめたコードの会話、返信・編集・削除・会話の解決、diff の行へのコメント、未解決の会話だけを表示
- **PR 情報**: レビュアー、担当者、ラベルを検索して選択、コミットごとの diff、チェック結果、PR ブランチのチェックアウト
- **Issue**: 作成、編集、コメント、クローズ（完了 / 対応しない）、ラベル、担当者、マイルストーン、会話のロック
- **Actions**: `workflow_dispatch` ワークフローを入力値付きで実行、Job・Step の進行状況、ログ、キャンセル、再実行
- 本文とコメントは Markdown で表示し、タスクリストはクリックでチェックできます

**SSH と GitHub アカウント**

- SSH 鍵の生成（Ed25519、RSA 4096）、プロファイルごとの鍵一覧、公開鍵のコピー
- アプリ内で GitHub にログインし、作成した鍵を GitHub アカウントにそのまま登録

**その他**

- 表示言語: 한국어、English、简体中文、日本語。既定ではシステムの言語に従い、環境設定 → UI 設定 で変更できます
- ダーク / ライト / システムのテーマ、ウィンドウ全体の拡大・縮小
- 外部エディター、ターミナル、diff / merge ツールとの連携
- コミットテンプレート、GPG / SSH によるコミット署名の設定

## 技術スタック

| 区分 | ライブラリ | バージョン |
|---|---|---|
| アプリシェル | [Tauri](https://tauri.app) | 2.12 (CLI 2.13) |
| バックエンド | Rust、serde | 1.95、1.0 |
| UI | [React](https://react.dev) | 19.3 |
| 言語 | [TypeScript](https://www.typescriptlang.org) | 7.0 |
| バンドラー | [Vite](https://vite.dev)、`@vitejs/plugin-react` | 8.4、6.3 |
| テスト | [Vitest](https://vitest.dev)、`cargo test` | 5.1 |
| パッケージ管理 | [pnpm](https://pnpm.io) | 10.33 |

フロントエンドのランタイム依存は `react`、`react-dom`、`@tauri-apps/api`、`@tauri-apps/plugin-dialog` の 4 つだけです。状態管理、仮想スクロール、グラフ描画は外部ライブラリを使わずにプロジェクト内で実装しています。

## 必要なもの

- macOS、Xcode Command Line Tools（`xcode-select --install`）
- [Rust](https://rustup.rs) 1.95 以上
- Node.js と pnpm 10
- `git`
- [GitHub CLI](https://cli.github.com) `gh` — GitHub 機能（Pull Request · Issue · Actions、リポジトリ一覧、アプリ内ログイン、SSH 鍵の登録）に必要です。なくても Git 機能はすべて動作します。

## 開発

```sh
pnpm install
pnpm tauri dev
```

`pnpm tauri dev` は Vite 開発サーバー（ポート 1420）を起動し、アプリのウィンドウを開きます。フロントエンドは保存するとすぐに反映され、Rust のコードを変更するとアプリが再ビルドされます。

| コマンド | 内容 |
|---|---|
| `pnpm tauri dev` | 開発モードでアプリを実行 |
| `pnpm typecheck` | TypeScript の型チェック |
| `pnpm test` | フロントエンドの単体テスト（Vitest） |
| `cargo test`（`src-tauri/` で） | バックエンドのテスト。一時リポジトリで実際の `git` を実行します。 |
| `pnpm tauri build --bundles app` | リリース用 `.app` をビルド |
| `pnpm tauri icon src-tauri/icons/source/app-icon.png` | 元画像からすべてのサイズのアイコンを再生成 |

### 翻訳

画面の文言は `src/locales/` に名前空間ごとの JSON として置かれ、各項目に 4 つの言語を並べて書きます。Rust が作るメッセージ（エラー、操作結果、メニュー）は `src-tauri/src/locales.rs` にあります。

```json
"prefs.language.label": { "ko": "언어", "en": "Language", "zh": "语言", "ja": "言語" }
```

キーは `<namespace>.<scope>.<role>[.<name>]` の形式です。ロールの一覧とルールは [src/locales/README.md](src/locales/README.md) にあります。存在しないキーを使うと型チェックでエラーになり、形式が違うキー、言語が欠けているキー、使われていないキーは `pnpm test` と `cargo test` でエラーになります。

## ビルドとインストール

```sh
pnpm tauri build --bundles app
cp -R src-tauri/target/release/bundle/macos/GitCrab.app /Applications/
```

配布用の `.dmg` は `pnpm tauri build --bundles app,dmg` で作成します。成果物は `src-tauri/target/release/bundle/dmg/` にできます。

ビルドした Mac では、アプリはそのまま開けます。macOS でのみビルドして使用しており、Windows と Linux は検証していません。

## ショートカット

| ショートカット | 動作 |
|---|---|
| ⌘T / ⌘W / ⌘⇧T | 新しいタブ / タブを閉じる / 閉じたタブを開き直す |
| ⌘O | リポジトリを開く |
| ⌘, | 環境設定 |
| ⌘J | 左パネルの表示切り替え |
| ⌘F / ⌘⌥F | コミット検索 / ブランチのフィルター |
| ⌘L | Fetch |
| ⌘B | ブランチを作成 |
| ⌘⇧S / ⌘⇧U | すべてステージ / すべてステージ解除 |
| ⌘Enter / ⌘⇧Enter | コミット / すべてステージしてコミット |
| ⌘Z / ⌘⇧Z | 取り消す / やり直す |
| Esc | GitHub 画面を閉じてグラフに戻る |
| ⌘+ / ⌘- / ⌘0 | 拡大 / 縮小 / 実際のサイズ |

## プロジェクト構成

```
src/                    React フロントエンド
  App.tsx               タブ、プロファイル、環境設定をまとめる最上位のシェル
  RepoView.tsx          リポジトリのタブ 1 つ（グラフ + パネル）
  api.ts                Rust コマンドの呼び出し
  prefs.tsx             プロファイルごとの環境設定
  profiles.ts           プロファイルの一覧と切り替え
  github.ts             GitHub API の呼び出しとレスポンスの型
  markdown.ts           GitHub Markdown パーサー（HTML は実行しません）
  i18n.tsx              翻訳の参照（t、tn）と表示言語
  locales/              言語ごとの文言（名前空間ごとの JSON）、キーのルール
  components/           GraphView、StagingPanel、CommitPanel、Preferences …
  components/github/    Pull Request · Issue · Actions の画面
  *.test.ts             純粋なロジックの単体テスト
src-tauri/
  src/lib.rs            Tauri コマンドの登録、結合テスト
  src/git.rs            git プロセスの実行（環境変数、SSH 鍵の指定）
  src/shell_env.rs      ターミナルと同じ PATH を読み取り、すべての外部ツールに使用
  src/graph.rs          コミットグラフのレーン計算
  src/actions.rs        checkout、merge、rebase などの変更操作
  src/undo.rs           Undo / Redo の履歴
  src/github.rs         GitHub ログイン（デバイス認証）、gh CLI による SSH 鍵の登録と GitHub API リクエスト
  src/ssh.rs            SSH 鍵の生成と一覧
  src/i18n.rs           バックエンドのメッセージ翻訳（t! マクロ）
  src/locales.rs        バックエンドのメッセージ文言
  icons/                アプリアイコン（source/app-icon.png が元画像）
```

## データの保存場所

- **プロファイル、環境設定、タブ一覧**: アプリの WebView の localStorage。リポジトリの中には何も書き込みません。
- **Git の設定**: 作成者、署名、既定のブランチなどは `git config` で `~/.gitconfig` またはリポジトリの `.git/config` に書き込みます。
- **SSH 鍵**: `ssh-keygen` で `~/.ssh` の下に作成します。既存のファイルは上書きしません。
- **GitHub トークン**: アプリはファイルとして保存しません。`gh` CLI が macOS のキーチェーンに保存したトークンを読み取り、実行中だけメモリに保持します。
- **GitHub データ**: Pull Request、Issue、Actions の内容は保存せず、開くたびに GitHub から読み込みます。
