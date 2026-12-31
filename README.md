<div align="center">

<img src=".github/assets/icon.png" width="128" height="128" alt="GitCrab 아이콘" />

# GitCrab

**커밋 그래프를 중심으로 쓰는 가볍고 빠른 데스크톱 Git 클라이언트**

**한국어** · [English](README.en.md) · [简体中文](README.zh.md) · [日本語](README.ja.md)

[![Tauri](https://img.shields.io/badge/Tauri-2.12-24C8D8?logo=tauri&logoColor=white)](https://tauri.app)
[![React](https://img.shields.io/badge/React-19.3-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Rust](https://img.shields.io/badge/Rust-1.95-000000?logo=rust&logoColor=white)](https://www.rust-lang.org)
[![Vite](https://img.shields.io/badge/Vite-8.4-646CFF?logo=vite&logoColor=white)](https://vite.dev)
![Platform](https://img.shields.io/badge/platform-macOS%20(Apple%20Silicon%20%7C%20Intel)-lightgrey?logo=apple)

[웹사이트](https://gitcrab.maeng.dev/) · [다운로드](#다운로드) · [주요 기능](#주요-기능) · [개발](#개발) · [단축키](#단축키)

<img src="site/assets/main-ko.webp" alt="커밋 그래프, 브랜치 목록, 커밋 상세가 보이는 GitCrab 메인 화면" />

</div>

Tauri 2(Rust)와 React 19로 만들었습니다. 설치 파일은 약 5MB, 설치된 앱은 약 8MB입니다.

Git 동작은 라이브러리로 다시 구현하지 않고 이 컴퓨터에 설치된 `git` CLI를 그대로 실행합니다. 터미널에서 쓰는 설정, 훅, SSH 구성이 앱에서도 똑같이 적용됩니다.

## 다운로드

**[최신 버전 받기 (Releases)](../../releases/latest)** — `.dmg` 파일. 0.1.14부터 유니버설 빌드라서 Apple Silicon과 Intel Mac에서 모두 실행됩니다. 0.1.13까지는 Apple Silicon 전용입니다.

### 터미널로 설치 (권장)

```sh
curl -fsSL https://raw.githubusercontent.com/maeng2418/GitCrab/main/install.sh | sh
```

최신 버전을 받아 Applications 폴더에 설치합니다. 이 방법으로 설치하면 `xattr` 명령이 필요 없습니다. 이미 설치되어 있으면 최신 버전으로 교체하므로, 실행 중인 GitCrab은 먼저 종료하세요. 스크립트 내용은 [install.sh](install.sh)에서 볼 수 있습니다.

### `.dmg`로 설치

1. `.dmg`를 열고 GitCrab을 Applications 폴더로 끌어다 놓습니다. `.dmg` 창 안에서 바로 실행하지 마세요.
2. 앱이 Apple 공증을 받지 않아 처음 실행할 때 macOS가 막습니다. 터미널에서 아래 명령을 한 번 실행합니다.

   ```sh
   xattr -cr /Applications/GitCrab.app
   ```

3. Applications 폴더에서 GitCrab을 엽니다.

이 명령을 실행하기 전에 열면 "'GitCrab'은(는) 손상되었기 때문에 열 수 없습니다"라는 경고가 나올 수 있습니다. 파일이 손상된 것이 아니므로 **취소**를 누르고 2단계를 실행하면 됩니다. "휴지통으로 이동"은 누르지 마세요.

### 업데이트와 요구 사항

0.1.2부터는 앱이 새 버전을 알려 줍니다. 실행할 때와 6시간마다 확인하고, 새 버전이 있으면 오른쪽 아래 알림에서 "업데이트 후 재시작"을 누르면 설치한 뒤 다시 열립니다. 환경설정 > 일반 > 업데이트에서 바로 확인하거나 자동 확인을 끌 수 있습니다. 위 설치 단계는 처음 한 번만 필요합니다.

`git`이 설치되어 있어야 합니다. Intel Mac 실기기에서는 아직 확인하지 않았습니다.

버전별 변경 내역은 [CHANGELOG.md](CHANGELOG.md)에 있습니다.

## 화면

| 스테이징과 diff | 프로필 |
|---|---|
| <img src="site/assets/diff-ko.webp" alt="hunk 단위 diff와 스테이징 패널" /> | <img src="site/assets/profiles-ko.webp" alt="프로필별 작성자와 GitHub 계정 설정" /> |
| 파일·hunk 단위로 스테이징하고 바로 커밋합니다. | 회사·개인 프로필을 전환하면 탭, 설정, 작성자가 함께 바뀝니다. |

## 주요 기능

**그래프와 히스토리**

- 브랜치 레인, 작성자 아바타, 브랜치/태그 칩이 있는 커밋 그래프
- 열(브랜치/태그, 그래프, 메시지, 작성자, 날짜, SHA)별 표시 여부와 너비 조절
- 스크롤하면 이전 커밋을 이어서 불러오기 (기본 2,000개씩)
- 커밋 검색(⌘F), 브랜치별 Solo / 숨기기

**작업 트리와 커밋**

- 파일·hunk 단위 스테이징, 변경 전체 버리기
- Path / Tree 파일 목록, hunk / split diff 보기. 드래그하면 코드만 선택되고, split에서는 한쪽만 선택됩니다
- 커밋 메시지 수정(reword), 인터랙티브 리베이스
- 대부분의 작업을 Undo / Redo (⌘Z / ⌘⇧Z)

**브랜치와 원격**

- 브랜치 만들기, 이름 바꾸기, 삭제, 체크아웃, 머지, 리베이스, 체리픽, revert, reset
- Fetch / Pull(merge, fast-forward만, rebase) / Push, 자동 fetch
- remote가 없는 저장소를 GitHub에 새로 만들어 연결하거나 기존 URL에 연결
- Stash 저장과 pop, 태그와 주석 태그

**저장소**

- 여러 저장소를 탭으로 열기, 닫은 탭 다시 열기
- URL로 Clone, GitHub 계정의 저장소 목록에서 골라 Clone, 새 저장소 만들기

**프로필**

- 회사·개인처럼 프로필을 여러 개 두고 전환
- 프로필마다 환경설정, 열어 둔 탭, 최근 저장소, SSH 키, GitHub 계정이 따로 저장됨
- 전환하면 그 프로필의 작성자(`user.name` / `user.email`)와 SSH 키(`core.sshCommand`)가 `~/.gitconfig`에 기록되어, 터미널의 git도 같은 작성자와 키를 씀

**GitHub: Pull Request · Issue · Actions**

GitHub 저장소를 열면 좌측 패널에 GitHub 영역이 생기고, 항목을 누르면 그래프 자리에 목록과 상세 화면이 열립니다. 요청은 현재 프로필의 GitHub 계정으로 나갑니다.

- **Pull Request**: 생성, 편집, 닫기, 병합(squash · merge · rebase). 병합할 수 없으면 버튼이 꺼지고 이유가 표시됩니다.
- **리뷰**: 승인 / 변경 요청 / 코멘트 제출, 리뷰별로 묶인 코드 대화, 답글·편집·삭제·대화 해결, diff 줄에 코멘트 달기, 미해결 대화만 보기
- **PR 정보**: 리뷰어 요청, 담당자, 라벨을 검색해서 고르기, 커밋별 diff, 체크 결과, PR 브랜치 체크아웃
- **Issue**: 생성, 편집, 댓글, 닫기(완료 / 하지 않음), 라벨, 담당자, 마일스톤, 대화 잠금
- **Actions**: `workflow_dispatch` 워크플로를 입력값과 함께 실행, Job·Step 진행 상황, 로그, 취소, 다시 실행
- 본문과 댓글은 Markdown으로 표시하고, 체크리스트는 눌러서 체크할 수 있습니다

**SSH와 GitHub 계정**

- SSH 키 생성(Ed25519, RSA 4096), 프로필별 키 목록, 공개키 복사
- 앱 안에서 GitHub 로그인, 만든 키를 GitHub 계정에 바로 등록

**그 밖에**

- 표시 언어: 한국어, English, 简体中文, 日本語. 기본은 시스템 언어를 따르고 환경설정 → UI 설정에서 바꿉니다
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
- [GitHub CLI](https://cli.github.com) `gh` — GitHub 기능(Pull Request · Issue · Actions, 저장소 목록, 앱 내 로그인, SSH 키 등록)에 필요합니다. 없어도 Git 기능은 모두 동작합니다.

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

### 번역

화면 문구는 `src/locales/`에 네임스페이스별 JSON으로 있고, 항목마다 네 언어를 나란히 둡니다. Rust가 만드는 메시지(오류, 작업 결과, 메뉴)는 `src-tauri/src/locales.rs`에 있습니다.

```json
"prefs.language.label": { "ko": "언어", "en": "Language", "zh": "语言", "ja": "言語" }
```

키는 `<namespace>.<scope>.<role>[.<name>]` 형식입니다. 역할 목록과 규칙은 [src/locales/README.md](src/locales/README.md)에 있습니다. 없는 키를 쓰면 타입 검사에서 걸리고, 형식이 틀리거나 언어가 빠지거나 쓰이지 않는 키는 `pnpm test`와 `cargo test`에서 걸립니다.

## 빌드와 설치

```sh
pnpm tauri build --bundles app
cp -R src-tauri/target/release/bundle/macos/GitCrab.app /Applications/
```

배포용 `.dmg`는 `pnpm tauri build --bundles app,dmg`로 만듭니다. 결과물은 `src-tauri/target/release/bundle/dmg/`에 생깁니다.

직접 빌드한 Mac에서는 앱이 그대로 열립니다. macOS에서만 빌드하고 사용해 봤고, Windows와 Linux는 검증하지 않았습니다.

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
| Esc | GitHub 화면을 닫고 그래프로 돌아가기 |
| ⌘+ / ⌘- / ⌘0 | 확대 / 축소 / 실제 크기 |

## 프로젝트 구조

```
src/                    React 프런트엔드
  App.tsx               탭, 프로필, 환경설정을 묶는 최상위 셸
  RepoView.tsx          저장소 탭 하나 (그래프 + 패널)
  api.ts                Rust 명령 호출을 모은 곳
  prefs.tsx             프로필별 환경설정
  profiles.ts           프로필 목록과 전환
  github.ts             GitHub API 호출과 응답 타입
  markdown.ts           GitHub Markdown 파서 (HTML을 실행하지 않음)
  i18n.tsx              번역 조회 (t, tn)와 표시 언어
  locales/              언어별 문구 (네임스페이스별 JSON), 키 규칙 문서
  components/           GraphView, StagingPanel, CommitPanel, Preferences …
  components/github/    Pull Request · Issue · Actions 화면
  *.test.ts             순수 로직 단위 테스트
src-tauri/
  src/lib.rs            Tauri 명령 등록, 통합 테스트
  src/git.rs            git 프로세스 실행 (환경 변수, SSH 키 지정)
  src/shell_env.rs      터미널과 같은 PATH를 읽어 모든 외부 도구에 적용
  src/graph.rs          커밋 그래프 레인 계산
  src/actions.rs        checkout, merge, rebase 등 변경 작업
  src/undo.rs           Undo / Redo 기록
  src/github.rs         GitHub 로그인(기기 인증), gh CLI를 통한 SSH 키 등록과 GitHub API 요청
  src/ssh.rs            SSH 키 생성과 목록
  src/i18n.rs           백엔드 메시지 번역 (t! 매크로)
  src/locales.rs        백엔드 메시지 문구
  icons/                앱 아이콘 (source/app-icon.png가 원본)
```

## 데이터가 저장되는 곳

- **프로필, 환경설정, 탭 목록**: 앱 웹뷰의 localStorage. 저장소 안에는 아무것도 쓰지 않습니다.
- **Git 설정**: 작성자, 서명, 기본 브랜치 등은 `git config`로 `~/.gitconfig` 또는 저장소의 `.git/config`에 기록합니다.
- **SSH 키**: `~/.ssh` 아래에 `ssh-keygen`으로 만듭니다. 이미 있는 파일은 덮어쓰지 않습니다.
- **GitHub 토큰**: 앱이 파일로 보관하지 않습니다. `gh` CLI가 macOS 키체인에 저장한 토큰을 읽어 실행 중에만 메모리에 둡니다.
- **GitHub 데이터**: Pull Request, Issue, Actions 내용은 저장하지 않고 열 때마다 GitHub에서 읽습니다.
