import { t } from "../../i18n";
import { PREF_RANGES } from "../../prefRanges";
import { Check, Field, NumberInput, usePrefSetter } from "./fields";

export function EditorSection() {
  const { prefs, set } = usePrefSetter();
  return (
    <>
      <Field label={t("prefs.fontSize.label")}>
        <NumberInput value={prefs.diffFontSize} {...PREF_RANGES.diffFontSize} onChange={set("diffFontSize")} />
      </Field>
      <Field label={t("prefs.tabSize.label")}>
        <NumberInput value={prefs.tabSize} {...PREF_RANGES.tabSize} onChange={set("tabSize")} />
      </Field>
      <Field label={t("prefs.wordWrap.label")}>
        <Check checked={prefs.wordWrap} onChange={set("wordWrap")}>
          {t("prefs.wordWrap.option.on")}
        </Check>
      </Field>
      <Field label={t("prefs.lineNumbers.label")}>
        <Check checked={prefs.showLineNumbers} onChange={set("showLineNumbers")}>
          {t("prefs.toggle.option.show")}
        </Check>
      </Field>
    </>
  );
}
