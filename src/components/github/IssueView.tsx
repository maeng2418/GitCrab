import { useState } from "react";
import type { GithubApi } from "../../github";
import { useContextMenu } from "../ContextMenu";
import { ColumnResizer, CommentCard, Composer, errorText, Loading, SideSection, StatePill, useLoad, useRefresh, PanelToggle, useGhPanels, CloseToGraph } from "./shared";
import { EditTitleBody, IssueSidebar, type DetailProps } from "./PullRequestView";

export function IssueDetail({ api, me, number, onChanged, onOpenUrl, onError }: DetailProps) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const openMenu = useContextMenu();
  const panels = useGhPanels();
  const issue = useLoad(() => api.issue(number));
  const comments = useLoad(() => api.comments(number));
  useRefresh(issue.reload, comments.reload);

  if (!issue.data) return <Loading error={issue.error} what="이슈를" />;
  const it = issue.data;
  const reloadAll = () => {
    issue.reload();
    comments.reload();
    onChanged();
  };
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      reloadAll();
    } catch (e) {
      onError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const close = (e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    openMenu({ clientX: r.left, clientY: r.top - 70 }, [
      { label: "완료로 닫기", onClick: () => void act(() => api.updateIssue(number, { state: "closed", state_reason: "completed" })) },
      { label: "하지 않기로 닫기 (not planned)", onClick: () => void act(() => api.updateIssue(number, { state: "closed", state_reason: "not_planned" })) },
    ]);
  };
  const pickMilestone = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    void api
      .milestones()
      .then((list) =>
        openMenu({ clientX: r.left, clientY: r.bottom + 2 }, [
          ...(list.length ? list.map((m) => ({ label: m.title, checked: it.milestone?.number === m.number, onClick: () => void act(() => api.updateIssue(number, { milestone: m.number })) })) : [{ label: "열린 마일스톤이 없습니다", disabled: true }]),
          ...(it.milestone ? ["separator" as const, { label: "마일스톤 해제", onClick: () => void act(() => api.updateIssue(number, { milestone: null })) }] : []),
        ]),
      )
      .catch((err) => onError(errorText(err)));
  };

  return (
    <div className="gh-detail split">
      <div className="gh-detail-col">
      <header className="gh-detail-head">
        <div className="gh-title-row">
          <PanelToggle which="list" only="closed" />
          <StatePill kind={it.state}>{it.state === "open" ? "Open" : "Closed"}</StatePill>
          <h2>
            {it.title} <span className="dim">#{it.number}</span>
          </h2>
          {it.user.login === me && (
            <button className="btn" onClick={() => setEditing((v) => !v)}>
              {editing ? "편집 취소" : "편집"}
            </button>
          )}
          <button className="btn" onClick={() => onOpenUrl(it.html_url)}>
            브라우저에서 열기
          </button>
          <PanelToggle which="side" only="closed" />
          <CloseToGraph />
        </div>
        <div className="dim small">
          <strong className="gh-strong">{it.user.login}</strong> 님이 열었습니다 · 댓글 {it.comments}개{it.locked ? " · 대화 잠김" : ""}
        </div>
      </header>
      <div className="gh-detail-body">
        <div className="gh-main">
          {editing ? (
            <EditTitleBody title={it.title} body={it.body ?? ""} onCancel={() => setEditing(false)} onSave={(title, body) => api.updateIssue(number, { title, body }).then(() => (setEditing(false), reloadAll()))} />
          ) : (
            <CommentCard login={it.user.login} time={it.created_at} body={it.body} canEdit={false} onTasks={(body) => api.updateIssue(number, { body }).then(issue.reload)} />
          )}
          {!comments.data && <Loading error={comments.error} what="댓글을" />}
          {comments.data?.map((c) => (
            <CommentCard key={c.id} login={c.user.login} time={c.created_at} body={c.body} canEdit={c.user.login === me} onEdit={(body) => api.editComment(c.id, body).then(comments.reload)} onDelete={() => api.deleteComment(c.id).then(reloadAll)} />
          ))}
          <Composer
            placeholder="댓글 작성…"
            submitLabel="댓글 달기"
            onSubmit={(body) => api.addComment(number, body).then(reloadAll)}
            extra={
              it.state === "open" ? (
                <button className="btn" disabled={busy} onClick={close}>
                  이슈 닫기 ▾
                </button>
              ) : (
                <button className="btn" disabled={busy} onClick={() => void act(() => api.updateIssue(number, { state: "open" }))}>
                  다시 열기
                </button>
              )
            }
          />
        </div>
      </div>
      </div>
        {panels.side && <ColumnResizer which="ghSide" />}
        <aside className="gh-side" hidden={!panels.side}>
          <div className="gh-side-top">
            <PanelToggle which="side" only="open" />
            <span>상세 정보</span>
          </div>
          <IssueSidebar api={api} issue={it} act={act} onError={onError} />
          <SideSection title="마일스톤" action="설정" onAction={pickMilestone}>
            {it.milestone ? <div>{it.milestone.title}</div> : <div className="dim">없음</div>}
          </SideSection>
          <SideSection title="대화">
            <button className="btn" disabled={busy} onClick={() => void act(() => api.lock(number, !it.locked))}>
              {it.locked ? "대화 잠금 해제" : "대화 잠금"}
            </button>
          </SideSection>
        </aside>
    </div>
  );
}

/** Form for opening an issue. */
export function NewIssue(p: { api: GithubApi; onCreated: (number: number) => void; onCancel: () => void }) {
  const [title, setTitle] = useState("");
  return (
    <div className="gh-detail">
      <header className="gh-detail-head">
        <div className="gh-title-row">
          <PanelToggle which="list" only="closed" />
          <h2>새 이슈</h2>
          <CloseToGraph />
        </div>
      </header>
      <div className="gh-detail-body">
        <div className="gh-main">
          <div className="gh-form">
            <label className="gh-field">
              <span>제목</span>
              <input className="input" value={title} autoFocus onChange={(e) => setTitle(e.target.value)} />
            </label>
            <Composer
              placeholder="설명 (재현 방법, 기대한 동작 등)"
              submitLabel="이슈 만들기"
              rows={8}
              allowEmpty
              onCancel={p.onCancel}
              onSubmit={(body) => (title.trim() ? p.api.createIssue({ title: title.trim(), body }).then((i) => p.onCreated(i.number)) : Promise.reject(new Error("제목을 입력하세요")))}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
