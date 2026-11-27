import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/index.css";

async function start() {
  // Browser-only UI preview during development (see src/dev/previewBackend.ts).
  if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) {
    const { installPreviewBackend } = await import("./dev/previewBackend");
    installPreviewBackend();
  }
  const { default: App } = await import("./App");
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void start();
