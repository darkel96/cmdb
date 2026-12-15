import { StrictMode, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, createHashRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import { Navigate } from "react-router";
import { AppShell } from "@/components/layout/AppShell";
import { LoginPage } from "@/pages/LoginPage";
import { NotFoundPage } from "@/pages/NotFoundPage";
import { StartPage } from "@/pages/StartPage";
import { AuthProvider } from "@/state/auth";
import { applyFavicon } from "@/components/Branding";
import "./index.css";

/**
 * Seiten erst beim ersten Aufruf laden (eigene Datei je Seite): Die Startseite öffnet schneller. Der Router lädt die
 * Seite vor dem Wechsel, daher kein Zwischenzustand und die Übergangs-Animation zeigt die fertige Seite.
 */
const page =
  <M,>(load: () => Promise<M>, pick: (m: M) => ComponentType) =>
  async () => ({ Component: pick(await load()) });
const Blank = () => null;

// GitHub Pages kennt keine SPA-Weiterleitung, dort laufen die Adressen über „#/…“
const createRouter = import.meta.env.VITE_ROUTER === "hash" ? createHashRouter : createBrowserRouter;

const router = createRouter([
  { path: "/login", element: <LoginPage /> },
  {
    element: <AppShell />,
    // Erster Aufruf direkt auf einer nachgeladenen Seite: bis sie da ist, nichts anzeigen
    HydrateFallback: Blank,
    children: [
      { path: "/", element: <StartPage /> },
      { path: "/bereich/:id", lazy: page(() => import("@/pages/SectionPage"), (m) => m.SectionPage) },
      { path: "/bereich/:id/neu", lazy: page(() => import("@/pages/AreaCreatePage"), (m) => m.AreaCreatePage) },
      { path: "/bereich/:id/:itemId", lazy: page(() => import("@/pages/AreaPage"), (m) => m.AreaDetailPage) },
      { path: "/bereich/:id/:itemId/bearbeiten", lazy: page(() => import("@/pages/AreaCreatePage"), (m) => m.AreaCreatePage) },
      { path: "/bereich/:id/:itemId/datenblatt", lazy: page(() => import("@/pages/EslSheetPage"), (m) => m.EslSheetPage) },
      { path: "/kunden/neu", lazy: page(() => import("@/pages/CustomerFormPage"), (m) => m.CustomerFormPage) },
      { path: "/kunden/:customerId", lazy: page(() => import("@/pages/CustomerPage"), (m) => m.CustomerPage) },
      { path: "/kunden/:customerId/datenblatt", lazy: page(() => import("@/pages/CustomerSheetPage"), (m) => m.CustomerSheetPage) },
      { path: "/kunden/:customerId/bearbeiten", lazy: page(() => import("@/pages/CustomerFormPage"), (m) => m.CustomerFormPage) },
      // Frühere Adressen, jetzt Reiter der Verwaltung
      { path: "/stammdaten", element: <Navigate to="/verwaltung?tab=stammdaten" replace /> },
      { path: "/auflistungen/auslaufend", lazy: page(() => import("@/pages/ExpiringPage"), (m) => m.ExpiringPage) },
      { path: "/auflistungen/datenqualitaet", lazy: page(() => import("@/pages/DataQualityPage"), (m) => m.DataQualityPage) },
      { path: "/auflistungen/verlauf", lazy: page(() => import("@/pages/HistoryPage"), (m) => m.HistoryPage) },
      { path: "/suche", lazy: page(() => import("@/pages/SearchPage"), (m) => m.SearchPage) },
      { path: "/auflistungen/:reportId", lazy: page(() => import("@/pages/ReportsPage"), (m) => m.ReportPage) },
      { path: "/anlage-vertrag", element: <Navigate to="/verwaltung?tab=anlage-vertrag" replace /> },
      { path: "/verwaltung", lazy: page(() => import("@/pages/AdminPage"), (m) => m.AdminPage) },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);

applyFavicon();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  </StrictMode>,
);
