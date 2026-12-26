import { Feedback } from "./components/Feedback";
import { WatchProvider } from "./components/WatchControls";
import React from "react";
import type { createRoot } from "react-dom/client";
import { App } from "./App";

export function mount(create: typeof createRoot) {
  const rootElement = document.getElementById("root");
  if (!rootElement) throw new Error("Root container #root not found");

  create(rootElement).render(
    <React.StrictMode>
      <WatchProvider><Feedback><App /></Feedback></WatchProvider>
    </React.StrictMode>,
  );
}
