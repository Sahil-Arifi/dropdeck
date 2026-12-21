import { createRoot } from "react-dom/client";
import Home from "./page";
import "./globals.css";
import "./motion.css";
import "./stability.css";
if (location.hash !== "#sync-claims") createRoot(document.getElementById("root")!).render(<Home />);
