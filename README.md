# GitCrab

커밋 그래프를 중심으로 쓰는 데스크톱 Git 클라이언트입니다. Tauri 2(Rust)와 React 19로 만들었고, 설치된 앱 번들은 약 7MB입니다.

Git 동작은 라이브러리로 다시 구현하지 않고 이 컴퓨터에 설치된 `git` CLI를 그대로 실행합니다. 터미널에서 쓰는 설정, 훅, SSH 구성이 앱에서도 똑같이 적용됩니다.

> 현재 macOS에서만 빌드하고 사용해 봤습니다. Windows와 Linux용 아이콘과 일부 분기 코드는 있지만 검증하지 않았습니다.

## 주요 기능

**그래프와 히스토리**

- 브랜치 레인, 작성자 아바타, 브랜치/태그 칩이 있는 커밋 그래프
- 열(브랜치/태그, 그래프, 메시지, 작성자, 날짜, SHA)별 표시 여부와 너비 조절
- 스크롤하면 이전 커밋을 이어서 불러오기 (기본 2,000개씩)
- 커밋 검색(⌘F), 브랜치별 Solo / 숨기기

**작업 트리와 커밋**

- 파일·hunk 단위 스테이징, 변경 전체 버리기
- Path / Tree 파일 목록, hunk / split diff 보기
- 커밋 메시지 수정(reword), 인터랙티브 리베이스
- 대부분의 작업을 Undo / Redo (⌘Z / ⌘⇧Z)

**브랜치와 원격**

- 브랜치 만들기, 이름 바꾸기, 삭제, 체크아웃, 머지, 리베이스, 체리픽, revert, reset
- Fetch / Pull(merge, fast-forward만, rebase) / Push, 자동 fetch
- Stash 저장과 pop, 태그와 주석 태그

**저장소**

- 여러 저장소를 탭으로 열기, 닫은 탭 다시 열기
- URL로 Clone, GitHub 계정의 저장소 목록에서 골라 Clone, 새 저장소 만들기

**프로필**

- 회사·개인처럼 프로필을 여러 개 두고 전환
- 프로필마다 환경설정, 열어 둔 탭, 최근 저장소, SSH 키, GitHub 계정이 따로 저장됨
- 전환하면 그 프로필의 작성자가 `~/.gitconfig`의 `user.name` / `user.email`에 기록됨

**SSH와 GitHub**

- SSH 키 생성(Ed25519, RSA 4096), 프로필별 키 목록, 공개키 복사
- 앱 안에서 GitHub 로그인, 만든 키를 GitHub 계정에 바로 등록

**그 밖에**

- 다크 / 라이트 / 시스템 테마, 창 전체 확대·축소
- 외부 에디터, 터미널, diff / merge 도구 연결
- 커밋 템플릿, GPG / SSH 커밋 서명 설정

## 기술 스택

| 구분 | 라이브러리 | 버전 |
|---|---|---|
| 앱 셸 | [Tauri](https://tauri.app) | 2.12 (CLI 2.13) |
| 백엔드 | Rust, serde | 1.95, 1.0 |
| UI | [React](https://react.dev) | 19.3 |
| 언어 | [TypeScript](https://www.typescriptlang.org) | 7.0 |
| 번들러 | [Vite](https://vite.dev), `@vitejs/plugin-react` | 8.4, 6.3 |
| 테스트 | [Vitest](https://vitest.dev), `cargo test` | 5.1 |
| 패키지 관리 | [pnpm](https://pnpm.io) | 10.33 |

프런트엔드의 런타임 의존성은 `react`, `react-dom`, `@tauri-apps/api`, `@tauri-apps/plugin-dialog` 네 개뿐입니다. 상태 관리, 가상 스크롤, 그래프 그리기는 외부 라이브러리 없이 직접 구현했습니다.

## 필요한 것

- macOS, Xcode Command Line Tools (`xcode-select --install`)
- [Rust](https://rustup.rs) 1.95 이상
- Node.js와 pnpm 10
- `git`
- [GitHub CLI](https://cli.github.com) `gh` — 선택 사항입니다. GitHub 저장소 목록, 앱 내 로그인, SSH 키 등록에만 씁니다.

## 개발

```sh
pnpm install
pnpm tauri dev
```

`pnpm tauri dev`는 Vite 개발 서버(포트 1420)를 띄우고 앱 창을 엽니다. 프런트엔드는 저장하면 바로 반영되고, Rust 코드를 고치면 앱이 다시 빌드됩니다.

| 명령 | 하는 일 |
|---|---|
| `pnpm tauri dev` | 개발 모드로 앱 실행 |
| `pnpm typecheck` | TypeScript 타입 검사 |
| `pnpm test` | 프런트엔드 단위 테스트 (Vitest) |
| `cargo test` (`src-tauri/`에서) | 백엔드 테스트. 임시 저장소에 실제 `git`을 실행합니다. |
| `pnpm tauri build --bundles app` | 릴리스 `.app` 빌드 |
| `pnpm tauri icon src-tauri/icons/source/app-icon.png` | 원본 이미지로 모든 크기의 아이콘 다시 생성 |

## 빌드와 설치

```sh
pnpm tauri build --bundles app
cp -R src-tauri/target/release/bundle/macos/GitCrab.app /Applications/
```

`.dmg`까지 만들려면 `--bundles app` 없이 `pnpm tauri build`를 실행합니다.

앱은 서명과 공증을 하지 않습니다. 직접 빌드한 Mac에서는 그대로 열리지만, 다른 Mac으로 옮기면 Gatekeeper가 막습니다.

## 단축키

| 단축키 | 동작 |
|---|---|
| ⌘T / ⌘W / ⌘⇧T | 새 탭 / 탭 닫기 / 닫은 탭 다시 열기 |
| ⌘O | 저장소 열기 |
| ⌘, | 환경설정 |
| ⌘J | 좌측 패널 토글 |
| ⌘F / ⌘⌥F | 커밋 검색 / 브랜치 필터 |
| ⌘L | Fetch |
| ⌘B | 브랜치 만들기 |
| ⌘⇧S / ⌘⇧U | 모두 스테이징 / 모두 언스테이징 |
| ⌘Enter / ⌘⇧Enter | 커밋 / 전체 스테이징 후 커밋 |
| ⌘Z / ⌘⇧Z | 실행 취소 / 다시 실행 |
| ⌘+ / ⌘- / ⌘0 | 확대 / 축소 / 실제 크기 |

## 프로젝트 구조

```
src/                    React 프런트엔드
  App.tsx               탭, 프로필, 환경설정을 묶는 최상위 셸
  RepoView.tsx          저장소 탭 하나 (그래프 + 패널)
  api.ts                Rust 명령 호출을 모은 곳
  prefs.tsx             프로필별 환경설정
  profiles.ts           프로필 목록과 전환
  components/           GraphView, StagingPanel, CommitPanel, Preferences …
  *.test.ts             순수 로직 단위 테스트
src-tauri/
  src/lib.rs            Tauri 명령 등록, 통합 테스트
  src/git.rs            git 프로세스 실행 (환경 변수, SSH 키 지정)
  src/graph.rs          커밋 그래프 레인 계산
  src/actions.rs        checkout, merge, rebase 등 변경 작업
  src/undo.rs           Undo / Redo 기록
  src/github.rs         gh CLI를 통한 로그인과 SSH 키 등록
  src/ssh.rs            SSH 키 생성과 목록
  icons/                앱 아이콘 (source/app-icon.png가 원본)
```

## 데이터가 저장되는 곳

- **프로필, 환경설정, 탭 목록**: 앱 웹뷰의 localStorage. 저장소 안에는 아무것도 쓰지 않습니다.
- **Git 설정**: 작성자, 서명, 기본 브랜치 등은 `git config`로 `~/.gitconfig` 또는 저장소의 `.git/config`에 기록합니다.
- **SSH 키**: `~/.ssh` 아래에 `ssh-keygen`으로 만듭니다. 이미 있는 파일은 덮어쓰지 않습니다.
- **GitHub 토큰**: 앱이 보관하지 않습니다. `gh` CLI가 macOS 키체인에 저장한 토큰을 그때그때 읽어 씁니다.
