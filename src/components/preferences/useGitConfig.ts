import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { errorText } from "../../errors";
import { t } from "../../i18n";
import { IDENTITY_EVENT } from "../../profiles";
import type { GitConfig } from "../../types";

/** The git config shown and changed by the sections. */
export function useGitConfig(activeRepo: string | null, onError: (msg: string) => void) {
  const [config, setConfig] = useState<GitConfig | null>(null);
  // Name of the setting that was just written, shown for a moment.
  const [saved, setSaved] = useState<string | null>(null);

  const reloadConfig = useCallback(() => {
    api
      .gitConfig(activeRepo)
      .then(setConfig)
      .catch((e) => onError(errorText(e)));
  }, [activeRepo, onError]);
  useEffect(reloadConfig, [reloadConfig]);

  const setGit = async (scope: "global" | "local", key: string, value: string | null) => {
    try {
      await api.setGitConfig(activeRepo, scope, key, value);
      setSaved(t("prefs.gitConfig.message.saved", { key }));
      if (key.startsWith("user.")) window.dispatchEvent(new Event(IDENTITY_EVENT));
      window.setTimeout(() => setSaved(null), 1500);
      reloadConfig();
    } catch (e) {
      onError(errorText(e));
    }
  };
  const g = (key: string) => config?.global[key] ?? "";
  const l = (key: string) => config?.local[key] ?? "";

  return { g, l, setGit, reloadConfig, saved };
}

export type GitConfigAccess = ReturnType<typeof useGitConfig>;
