import { createRoot } from "react-dom/client";
import AdminPage from "./AdminPage";
import App from "./App";
import "./styles.css";

const root = createRoot(document.getElementById("root")!);
if (/^\/admin\/?$/.test(window.location.pathname)) {
  const key = new URLSearchParams(window.location.search).get("key");
  if (key !== null) window.history.replaceState(null, "", "/admin");
  document.title = "Админка — Литера";
  root.render(<AdminPage accessKey={key} />);
} else {
  root.render(<App />);
}
