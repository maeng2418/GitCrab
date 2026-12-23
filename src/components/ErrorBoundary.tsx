import { Component, Fragment, type ErrorInfo, type ReactNode } from "react";
import { clsx } from "clsx";
import { t, type Key } from "../i18n";
import { errorText } from "../errors";

interface Props {
  children: ReactNode;
  /** Translated when the fallback shows: the outermost boundary renders before the language is set. */
  title: Key;
  /** Label of the button that recovers from the error. */
  action: Key;
  /** What the button does. Left out, it mounts the children again from scratch. */
  onAction?: () => void;
  /** A change of this value clears the error, for example when the user goes to another screen. */
  resetKey?: unknown;
  /** Fills the window instead of the parent element. */
  fullWindow?: boolean;
}

interface State {
  failure: { error: unknown } | null;
  componentStack: string;
  attempt: number;
}

/** Shows a fallback in place of children that throw while rendering, so the rest of the app stays usable. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failure: null, componentStack: "", attempt: 0 };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { failure: { error } };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("Render error:", error, info.componentStack);
    this.setState({ componentStack: info.componentStack ?? "" });
  }

  componentDidUpdate(prev: Props) {
    if (this.state.failure && prev.resetKey !== this.props.resetKey) this.remount();
  }

  remount = () => this.setState((s) => ({ failure: null, componentStack: "", attempt: s.attempt + 1 }));

  copy = () => {
    const error = this.state.failure?.error;
    const stack = error instanceof Error ? error.stack : undefined;
    void navigator.clipboard.writeText([errorText(error), stack, this.state.componentStack].filter(Boolean).join("\n\n"));
  };

  render() {
    const { children, title, action, onAction, fullWindow } = this.props;
    if (!this.state.failure) return <Fragment key={this.state.attempt}>{children}</Fragment>;
    return (
      <div className={clsx("error-fallback", fullWindow && "full")} role="alert">
        <h2>{t(title)}</h2>
        <pre>{errorText(this.state.failure.error)}</pre>
        <div className="error-fallback-actions">
          <button className="btn primary" onClick={onAction ?? this.remount}>
            {t(action)}
          </button>
          <button className="btn" onClick={this.copy}>
            {t("common.crash.action.copyDetails")}
          </button>
        </div>
      </div>
    );
  }
}
