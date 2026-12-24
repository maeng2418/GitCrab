import { useState } from "react";
import { t } from "../../../i18n";
import { Composer } from "../shared";

export function EditTitleBody(p: { title: string; body: string; onSave: (title: string, body: string) => Promise<unknown>; onCancel: () => void }) {
  const [title, setTitle] = useState(p.title);
  return (
    <div className="gh-form">
      <label className="gh-field">
        <span>{t("pull.editForm.label.title")}</span>
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <Composer
        placeholder={t("pull.editForm.placeholder.body")}
        submitLabel={t("common.ui.action.save")}
        rows={6}
        initial={p.body}
        allowEmpty
        onCancel={p.onCancel}
        onSubmit={(body) => (title.trim() ? p.onSave(title.trim(), body) : Promise.reject(new Error(t("pull.editForm.error.titleRequired"))))}
      />
    </div>
  );
}
