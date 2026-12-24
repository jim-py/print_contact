import Checkout from "./Checkout";
import { createRoot } from "react-dom/client";
import AdminPage from "./AdminPage";
import App from "./App";
import { publicPage, ShopPage } from "./Seller";
import UploadPage from "./UploadPage";
import "./photos.css";
import "./styles.css";

const root = createRoot(document.getElementById("root")!);
const page = publicPage(window.location.pathname);
if (/^\/(cart|checkout(?:\/(delivery|promo|contacts|payment|result))?)\/?$/.test(location.pathname)) {
  root.render(<Checkout />);
} else if (page) {
  root.render(<ShopPage page={page} />);
} else if (/^\/upload\/?$/.test(window.location.pathname)) {
  document.title = "Фотографии для печати — Литера";
  root.render(<UploadPage token={window.location.hash.slice(1)} />);
} else if (/^\/admin\/?$/.test(window.location.pathname)) {
  const key = new URLSearchParams(window.location.search).get("key");
  if (key !== null) window.history.replaceState(null, "", "/admin");
  document.title = "Админка — Литера";
  root.render(<AdminPage accessKey={key} />);
} else {
  root.render(<App />);
}
