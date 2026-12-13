import { useEffect, useState } from "react";
import { Link, Route, Routes, useLocation } from "react-router-dom";
import { Box, Moon, Sun, Menu, X, ArrowUpRight } from "lucide-react";
import { BundleDetailPage } from "./pages/BundleDetailPage.js";
import { HomePage } from "./pages/HomePage.js";
import { RunDetailPage } from "./pages/RunDetailPage.js";
import { SharePage } from "./pages/SharePage.js";
import { DashboardFooter } from "./components/DashboardExtras.js";

function Brand() {
  return (
    <Link to="/" className="brand">
      <span>
        <Box size={22} strokeWidth={2.3} />
      </span>
      ReproBox
    </Link>
  );
}

export function App() {
  const location = useLocation();
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [location]);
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
      <nav className="mast" aria-label="Main">
        <div className="wrap mast-inner">
          <Brand />
          <div className="navlinks" id="navigation" data-open={menu}>
            <Link
              to="/"
              aria-current={
                location.pathname === "/" && !location.hash ? "page" : undefined
              }
            >
              Dashboard
            </Link>
            <Link to="/#recent">Recent bundles</Link>
            <Link to="/#workflow">How it works</Link>
          </div>
          <div className="tools">
            <button
              type="button"
              className="theme"
              aria-label="Toggle color theme"
              onClick={() => setDark((d) => !d)}
            >
              {dark ? <Sun size={18} /> : <Moon size={17} />}
            </button>
            <Link className="primary small" to="/#upload">
              New replay <ArrowUpRight size={15} />
            </Link>
            <button
              type="button"
              className="menu"
              aria-controls="navigation"
              aria-expanded={menu}
              aria-label="Menu"
              onClick={() => setMenu(!menu)}
            >
              {menu ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
        </div>
      </nav>
      <main className={location.pathname === "/" ? "wrap" : "wrap detail"}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/b/:id" element={<BundleDetailPage />} />
          <Route path="/r/:id" element={<RunDetailPage />} />
          <Route path="/s/:token" element={<SharePage />} />
        </Routes>
      </main>
      {location.pathname === "/" && (
        <DashboardFooter>
          <Brand />
        </DashboardFooter>
      )}
    </div>
  );
}
