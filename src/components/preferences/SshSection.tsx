import { useState } from "react";
import { t } from "../../i18n";
import { useProfiles } from "../../profiles";
import { Check, Field, usePrefSetter } from "./fields";
import { pickKeyFile } from "./pickKeyFile";
import { ExistingKeys, GenerateKey, keySlug } from "./sshKeys";
import type { GitConfigAccess } from "./useGitConfig";

export function SshSection({ git: { g }, onError }: { git: GitConfigAccess; onError: (msg: string) => void }) {
  const { prefs, update, set } = usePrefSetter();
  const { active } = useProfiles();
  // Keys of this profile; the selected key always counts as one of them.
  const ownedKeys = [...new Set([...prefs.sshKeys, prefs.sshPrivateKey].filter(Boolean))];
  const withKey = (path: string) => [...new Set([...ownedKeys, path])];
  // A key made again under a path the profile already lists leaves ownedKeys as it was, so the
  // list is told to read the files again.
  const [keysVersion, setKeysVersion] = useState(0);
  const keysChanged = () => setKeysVersion((v) => v + 1);
  return (
    <>
      <Field label={t("prefs.sshAgent.label")} help={t("prefs.sshAgent.help")}>
        <Check checked={prefs.useSshAgent} onChange={set("useSshAgent")}>
          {t("prefs.toggle.option.on")}
        </Check>
      </Field>
      <Field label={t("prefs.sshKey.label")} help={prefs.useSshAgent ? t("prefs.sshKey.help.agentOn") : t("prefs.sshKey.help.agentOff")}>
        <div className="row-inline">
          <button
            className="btn"
            onClick={async () => {
              const f = await pickKeyFile(t("prefs.sshKey.title.pick"));
              if (f) update({ sshPrivateKey: f, sshKeys: withKey(f), useSshAgent: false });
            }}
          >
            {t("prefs.file.action.browse")}
          </button>
          <span className="mono small path-text">{prefs.sshPrivateKey || t("prefs.sshKey.status.none")}</span>
          {prefs.sshPrivateKey && (
            <button className="btn small" onClick={() => update({ sshPrivateKey: "" })}>
              {t("prefs.sshKey.action.clear")}
            </button>
          )}
        </div>
      </Field>
      <ExistingKeys
        selected={prefs.sshPrivateKey}
        owned={ownedKeys}
        profileName={active?.label || active?.email || ""}
        account={active?.github ?? ""}
        version={keysVersion}
        onError={onError}
        onUse={(path) => update({ sshPrivateKey: path, useSshAgent: false })}
        onAdd={(path) => update({ sshKeys: withKey(path) })}
        onRemove={(path) => update({ sshKeys: ownedKeys.filter((k) => k !== path), ...(prefs.sshPrivateKey === path ? { sshPrivateKey: "" } : {}) })}
      />
      <GenerateKey
        defaultComment={g("user.email")}
        account={active?.github ?? ""}
        defaultName={`id_ed25519_${keySlug(active?.github || active?.email.split("@")[0] || "")}`}
        onGenerated={(path) => {
          update({ sshPrivateKey: path, sshKeys: withKey(path), useSshAgent: false });
          keysChanged();
        }}
        onRegistered={keysChanged}
        onUse={() => update({ useSshAgent: false })}
        agentOn={prefs.useSshAgent}
        onError={onError}
      />
    </>
  );
}
