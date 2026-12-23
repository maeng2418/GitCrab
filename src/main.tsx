import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";
import "./styles/index.css";

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 0, retry: false, refetchOnWindowFocus: false } },
});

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
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>,
);
