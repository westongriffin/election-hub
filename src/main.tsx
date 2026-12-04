import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

// A page chunk whose preloaded CSS or JS dependencies are gone after a deploy: let the import reject so the
// ErrorBoundary's retry and "Reload" message handle it (Vite would otherwise throw an uncaught error).
window.addEventListener("vite:preloadError", (e) => {
  console.warn("A page chunk failed to preload:", (e as Event & { payload?: unknown }).payload);
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
