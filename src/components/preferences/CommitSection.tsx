import { t } from "../../i18n";
import { Check, Field, usePrefSetter } from "./fields";

export function CommitSection() {
  const { prefs, update, set } = usePrefSetter();
  return (
    <>
      <Field label={t("prefs.commitTemplate.label")} help={t("prefs.commitTemplate.help")}>
        <textarea className="input mono" rows={5} value={prefs.commitTemplate} onChange={(e) => update({ commitTemplate: e.target.value })} placeholder={"feat: \n\nRefs "} />
        <Check checked={prefs.useCommitTemplate} onChange={set("useCommitTemplate")}>
          {t("prefs.commitTemplate.option.on")}
        </Check>
      </Field>
      <Field label={t("prefs.pushAfterCommit.label")}>
        <Check checked={prefs.pushAfterCommit} onChange={set("pushAfterCommit")}>
          {t("prefs.pushAfterCommit.option.on")}
        </Check>
      </Field>
      <Field label={t("prefs.skipHooks.label")} help={t("prefs.skipHooks.help")}>
        <Check checked={prefs.skipHooks} onChange={set("skipHooks")}>
          {t("prefs.skipHooks.option.on")}
        </Check>
      </Field>
      <Field label={t("prefs.stripComments.label")} help={t("prefs.stripComments.help")}>
        <Check checked={prefs.stripComments} onChange={set("stripComments")}>
          {t("prefs.stripComments.option.on")}
        </Check>
      </Field>
    </>
  );
}
