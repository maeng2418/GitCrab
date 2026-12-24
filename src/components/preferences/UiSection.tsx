import { LANGUAGES, t } from "../../i18n";
import { DEFAULT_PREFS, ZOOM_LEVELS, type Prefs } from "../../prefs";
import { Check, Field, usePrefSetter } from "./fields";

export function UiSection() {
  const { prefs, update, set } = usePrefSetter();
  return (
    <>
      <Field label={t("prefs.language.label")} help={t("prefs.language.help")}>
        <select className="input" value={prefs.language} onChange={(e) => update({ language: e.target.value as Prefs["language"] })}>
          <option value="system">{t("common.ui.option.system")}</option>
          {LANGUAGES.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("prefs.theme.label")}>
        <select className="input" value={prefs.theme} onChange={(e) => update({ theme: e.target.value as Prefs["theme"] })}>
          <option value="dark">{t("prefs.theme.option.dark")}</option>
          <option value="light">{t("prefs.theme.option.light")}</option>
          <option value="system">{t("common.ui.option.system")}</option>
        </select>
      </Field>
      <Field label={t("prefs.zoom.label")} help={t("prefs.zoom.help")}>
        <select className="input" value={prefs.zoom} onChange={(e) => update({ zoom: Number(e.target.value) })}>
          {ZOOM_LEVELS.map((z) => (
            <option key={z} value={z}>
              {Math.round(z * 100)}%
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("prefs.toolbarLabels.label")}>
        <Check checked={prefs.showToolbarLabels} onChange={set("showToolbarLabels")}>
          {t("prefs.toggle.option.show")}
        </Check>
      </Field>
      <Field label={t("prefs.dates.label")}>
        <Check checked={prefs.relativeDates} onChange={set("relativeDates")}>
          {t("prefs.dates.option.relative")}
        </Check>
      </Field>
      <Field label={t("prefs.authors.label")} help={t("prefs.authors.help")}>
        <Check checked={prefs.graphAvatars} onChange={set("graphAvatars")}>
          {t("prefs.authors.option.initials")}
        </Check>
        <Check checked={prefs.dimOthers} onChange={set("dimOthers")}>
          {t("prefs.authors.option.dimOthers")}
        </Check>
      </Field>
      <Field label={t("prefs.columns.label")}>
        <div className="check-grid">
          {(
            [
              ["refs", t("prefs.columns.option.refs")],
              ["graph", t("prefs.columns.option.graph")],
              ["message", t("prefs.columns.option.message")],
              ["author", t("prefs.columns.option.author")],
              ["date", t("prefs.columns.option.date")],
              ["sha", "SHA"],
            ] as const
          ).map(([k, label]) => (
            <Check key={k} checked={prefs.columns[k]} onChange={(v) => update({ columns: { ...prefs.columns, [k]: v } })}>
              {label}
            </Check>
          ))}
        </div>
        <button className="btn small" onClick={() => update({ columns: DEFAULT_PREFS.columns, layout: DEFAULT_PREFS.layout })}>
          {t("prefs.columns.action.reset")}
        </button>
      </Field>
    </>
  );
}
