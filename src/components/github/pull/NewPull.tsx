import { useMemo, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import type { GithubApi } from "../../../github";
import { t, type Key } from "../../../i18n";
import { Composer, errorText, useLoad, PanelToggle, CloseToGraph } from "../shared";

/** Messages are i18n keys: the schema is built once, the language can change while the form is open. */
const pullSchema = z.object({
  title: z.string().trim().min(1, "pull.newPull.error.titleRequired"),
  head: z.string().min(1, "pull.newPull.error.branchRequired"),
  base: z.string(),
  draft: z.boolean(),
  body: z.string(),
});

/** Form for opening a pull request from a pushed branch. */
export function NewPull(p: { api: GithubApi; head: string | null; branches: string[]; onCreated: (number: number) => void; onCancel: () => void }) {
  const repo = useLoad(() => p.api.repo(), ["repo"]);
  const defaultBranch = repo.data?.default_branch ?? "";
  const schema = useMemo(
    () =>
      pullSchema.superRefine((v, ctx) => {
        const target = v.base || defaultBranch;
        if (!target) ctx.addIssue({ code: "custom", path: ["base"], message: "pull.newPull.error.branchRequired" });
        else if (v.head === target) ctx.addIssue({ code: "custom", path: ["head"], message: "pull.newPull.error.sameBranch" });
      }),
    [defaultBranch],
  );
  const [failed, setFailed] = useState<string | null>(null);
  const { register, control, handleSubmit, reset, setValue, formState } = useForm({
    mode: "onChange",
    resolver: zodResolver(schema),
    defaultValues: { title: "", head: p.head ?? "", base: "", draft: false, body: "" },
  });
  const [head, base, draft] = useWatch({ control, name: ["head", "base", "draft"] });
  const target = base || defaultBranch;
  const invalid = formState.errors.title?.message ?? formState.errors.head?.message ?? formState.errors.base?.message;
  const submit = handleSubmit(async (v) => {
    setFailed(null);
    try {
      const pr = await p.api.createPull({ title: v.title, body: v.body.trim(), head: v.head, base: v.base || defaultBranch, draft: v.draft });
      reset();
      p.onCreated(pr.number);
    } catch (e) {
      setFailed(errorText(e));
    }
  });
  return (
    <div className="gh-detail">
      <header className="gh-detail-head">
        <div className="gh-title-row">
          <PanelToggle which="list" only="closed" />
          <h2>{t("pull.newPull.title")}</h2>
          <CloseToGraph />
        </div>
        <div className="dim small">{t("pull.newPull.help.pushed")}</div>
      </header>
      <div className="gh-detail-body">
        <div className="gh-main">
          <div className="gh-form">
            <div className="gh-form-row">
              <label className="gh-field">
                <span>{t("pull.newPull.label.head")}</span>
                <select className="input" {...register("head")}>
                  {!p.branches.includes(head) && <option value={head}>{head || t("pull.newPull.option.select")}</option>}
                  {p.branches.map((b) => (
                    <option key={b}>{b}</option>
                  ))}
                </select>
              </label>
              <label className="gh-field">
                <span>{t("pull.newPull.label.base")}</span>
                {/* Shows the repository default until the reader types one over it. */}
                <input className="input mono" value={target} onChange={(e) => setValue("base", e.target.value, { shouldValidate: true })} />
              </label>
            </div>
            <label className="gh-field">
              <span>{t("pull.newPull.label.title")}</span>
              <input className="input" autoFocus {...register("title")} />
            </label>
            <Controller
              control={control}
              name="body"
              render={({ field }) => (
                <Composer
                  placeholder={t("pull.newPull.placeholder.body")}
                  submitLabel={draft ? t("pull.newPull.action.createDraft") : t("pull.newPull.action.create")}
                  rows={8}
                  allowEmpty
                  onCancel={p.onCancel}
                  extra={
                    <label className="check">
                      <input type="checkbox" {...register("draft")} /> Draft
                    </label>
                  }
                  value={field.value}
                  onChange={field.onChange}
                  busy={formState.isSubmitting}
                  error={failed ?? (invalid ? t(invalid as Key) : null)}
                  onSubmit={() => submit()}
                />
              )}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
