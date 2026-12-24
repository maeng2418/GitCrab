import { t } from "../../i18n";
import { Check, CommitInput, Field } from "./fields";
import { pickKeyFile } from "./pickKeyFile";
import type { GitConfigAccess } from "./useGitConfig";

const bool = (v: string) => ["true", "yes", "on", "1"].includes(v.toLowerCase());

export function SigningSection({ git: { g, setGit } }: { git: GitConfigAccess }) {
  return (
    <>
      <Field label={t("prefs.signCommits.label")} help={t("prefs.signCommits.help")}>
        <Check checked={bool(g("commit.gpgsign"))} onChange={(v) => setGit("global", "commit.gpgsign", v ? "true" : null)}>
          {t("prefs.signCommits.option.on")}
        </Check>
      </Field>
      <Field label={t("prefs.signTags.label")} help={t("prefs.signTags.help")}>
        <Check checked={bool(g("tag.gpgsign"))} onChange={(v) => setGit("global", "tag.gpgsign", v ? "true" : null)}>
          {t("prefs.signTags.option.on")}
        </Check>
      </Field>
      <Field label={t("prefs.signFormat.label")}>
        <select className="input" value={g("gpg.format") || "openpgp"} onChange={(e) => setGit("global", "gpg.format", e.target.value === "openpgp" ? null : e.target.value)}>
          <option value="openpgp">OpenPGP (GPG)</option>
          <option value="ssh">SSH</option>
          <option value="x509">X.509</option>
        </select>
      </Field>
      <Field label={t("prefs.signingKey.label")} help={g("gpg.format") === "ssh" ? t("prefs.signingKey.help.ssh") : t("prefs.signingKey.help.gpg")}>
        <div className="row-inline grow">
          <CommitInput value={g("user.signingkey")} onCommit={(v) => setGit("global", "user.signingkey", v || null)} mono />
          {g("gpg.format") === "ssh" && (
            <button
              className="btn"
              onClick={async () => {
                const f = await pickKeyFile(t("prefs.signingKey.title.pick"));
                if (f) await setGit("global", "user.signingkey", f);
              }}
            >
              {t("prefs.file.action.browse")}
            </button>
          )}
        </div>
      </Field>
    </>
  );
}
