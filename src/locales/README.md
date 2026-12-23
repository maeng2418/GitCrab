# Translations

One file per namespace. Every entry holds all four languages:

```json
"prefs.language.label": { "ko": "언어", "en": "Language", "zh": "语言", "ja": "言語" }
```

## Key pattern

```
<namespace>.<scope>.<role>[.<name>]
```

| Part | Meaning | Example |
|---|---|---|
| `namespace` | The file the key lives in (`prefs.json` holds only `prefs.*`). | `prefs` |
| `scope` | The screen part or object the text belongs to. | `language`, `branchMenu`, `mergeBox` |
| `role` | What the text is, from the fixed list below. | `label` |
| `name` | Tells apart several texts of one role in one scope. Optional. | `dark` |

Every part is lowerCamelCase: letters and digits, starting with a lowercase letter.

### Roles

| Role | Use for |
|---|---|
| `title` | Heading of a dialog, panel or section |
| `label` | Name of a field, column or item |
| `help` | Explanation under or beside a field |
| `placeholder` | Placeholder of an input |
| `tooltip` | Tooltip or `title` attribute |
| `aria` | Text only for assistive technology |
| `action` | Button or menu item the user triggers |
| `option` | One choice in a select, radio group or toggle |
| `status` | State being shown (loading, counts, badges) |
| `empty` | Text shown when there is nothing to list |
| `message` | Result or notice (toast, inline note) |
| `confirm` | Question asked before doing something |
| `error` | Something failed or input is invalid |

### Examples

```
prefs.theme.label              테마
prefs.theme.option.dark        다크
menu.branch.action.delete      브랜치 삭제
menu.branch.confirm.delete     {branch} 브랜치를 삭제할까요?
repo.autoFetch.error.repeated  자동 fetch가 계속 실패합니다: {reason}
common.ui.action.cancel        취소
```

## Rules

- Words used everywhere (취소, 저장, 닫기…) live in `common.json` under the `ui` scope. Anything
  else belongs to the namespace of the screen that shows it, even if the Korean text is the same
  elsewhere: the same Korean can need different words in another language.
- Placeholders are `{name}` and must be the same in all four languages.
- Translate whole sentences. Never join translated pieces: word order differs by language.
- These stay in English on purpose, in every language. Do not report or translate them:
  - git command names and terms used as such: Fetch, Pull, Push, Stash, Pop, Clone, fast-forward,
    Solo, and the rebase verbs (Pick, Reword, Squash, Fixup, Drop).
  - GitHub's own names: Pull Requests, Issues, Actions, Jobs, Open, Closed, Merged, Draft, and the
    merge methods.
  - Product and key names (GitHub, SSH, Visual Studio Code, Esc…).
- `src/i18n.test.ts` checks the pattern, the namespace, that all four languages are present with
  the same placeholders, and that every key is used.

The Rust side follows the same pattern in `src-tauri/src/locales.rs`; there the namespace is the
module that words the message (`actions`, `undo`, `menu`…).
