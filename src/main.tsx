import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";

// Branch names, paths, SHAs and commit prefixes must stay exactly as typed. Without this, macOS
// text substitution ("Capitalize words automatically", autocorrect) rewrites them in the web view:
// a branch typed as "main" was created as "Main".
document.addEventListener(
  "focusin",
  (e) => {
    const el = e.target;
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
    el.setAttribute("autocapitalize", "off");
    el.setAttribute("autocorrect", "off");
    if (el instanceof HTMLInputElement) el.spellcheck = false;
  },
  true,
);

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
