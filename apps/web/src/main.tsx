import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "@fontsource/unbounded/500.css";
import "@fontsource/unbounded/600.css";
import "./index.css";

const root = document.getElementById("root");
if (!root) {
  throw new Error("Липсва елементът #root в index.html.");
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
