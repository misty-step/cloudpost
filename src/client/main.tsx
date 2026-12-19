import { Feedback } from "./components/Feedback";
import { WatchProvider } from "./components/WatchControls";
import React from "react";
import { createRoot } from "react-dom/client";
import "maplibre-gl/dist/maplibre-gl.css";
import "./styles/tokens.css";
import "./styles/identity.css";
import "./styles/feedback.css";
import "./styles/app.css";
import { App } from "./App";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root container #root not found");
}

createRoot(rootElement).render(
  <React.StrictMode>
    <WatchProvider><Feedback><App /></Feedback></WatchProvider>
  </React.StrictMode>,
);
