import { useEffect, useState } from "react";
import { Link, Route, Routes } from "react-router-dom";
import { Moon, Sun } from "lucide-react";
import { BundleDetailPage } from "./pages/BundleDetailPage.js";
import { HomePage } from "./pages/HomePage.js";
import { RunDetailPage } from "./pages/RunDetailPage.js";
import { SharePage } from "./pages/SharePage.js";

export function App() {
  const [dark, setDark] = useState(() => {
    try {
      return localStorage.getItem("reprobox.theme") === "dark";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    try {
      localStorage.setItem("reprobox.theme", dark ? "dark" : "light");
    } catch {
      /* Optional */
    }
  }, [dark]);

  return (
    <div className="min-h-screen">
      <nav className="border-b border-slate-200 bg-white/90 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <Link to="/" className="flex items-center gap-2 font-bold tracking-tight">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-rose-600" />
            ReproBox
          </Link>
          <button
            type="button"
            aria-label="Toggle color theme"
            onClick={() => setDark((d) => !d)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            {dark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            {dark ? "Light" : "Dark"}
          </button>
        </div>
      </nav>
      <main className="mx-auto max-w-6xl px-4 py-6">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/b/:id" element={<BundleDetailPage />} />
          <Route path="/r/:id" element={<RunDetailPage />} />
          <Route path="/s/:token" element={<SharePage />} />
        </Routes>
      </main>
    </div>
  );
}
