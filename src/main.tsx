import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, createHashRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import { Navigate } from "react-router";
import { AppShell } from "@/components/layout/AppShell";
import { AdminPage } from "@/pages/AdminPage";
import { LoginPage } from "@/pages/LoginPage";
import { NotFoundPage } from "@/pages/NotFoundPage";
import { SectionPage } from "@/pages/SectionPage";
import { EslSheetPage } from "@/pages/EslSheetPage";
import { AreaDetailPage } from "@/pages/AreaPage";
import { AreaCreatePage } from "@/pages/AreaCreatePage";
import { CustomerPage } from "@/pages/CustomerPage";
import { CustomerSheetPage } from "@/pages/CustomerSheetPage";
import { CustomerFormPage } from "@/pages/CustomerFormPage";
import { ReportPage } from "@/pages/ReportsPage";
import { ExpiringPage } from "@/pages/ExpiringPage";
import { StartPage } from "@/pages/StartPage";
import { SearchPage } from "@/pages/SearchPage";
import { DataQualityPage } from "@/pages/DataQualityPage";
import { HistoryPage } from "@/pages/HistoryPage";
import { AuthProvider } from "@/state/auth";
import { applyFavicon } from "@/components/Branding";
import "./index.css";

// GitHub Pages kennt keine SPA-Weiterleitung, dort laufen die Adressen über „#/…“
const createRouter = import.meta.env.VITE_ROUTER === "hash" ? createHashRouter : createBrowserRouter;

const router = createRouter([
  { path: "/login", element: <LoginPage /> },
  {
    element: <AppShell />,
    children: [
      { path: "/", element: <StartPage /> },
      { path: "/bereich/:id", element: <SectionPage /> },
      { path: "/bereich/:id/neu", element: <AreaCreatePage /> },
      { path: "/bereich/:id/:itemId", element: <AreaDetailPage /> },
      { path: "/bereich/:id/:itemId/bearbeiten", element: <AreaCreatePage /> },
      { path: "/bereich/:id/:itemId/datenblatt", element: <EslSheetPage /> },
      { path: "/kunden/neu", element: <CustomerFormPage /> },
      { path: "/kunden/:customerId", element: <CustomerPage /> },
      { path: "/kunden/:customerId/datenblatt", element: <CustomerSheetPage /> },
      { path: "/kunden/:customerId/bearbeiten", element: <CustomerFormPage /> },
      // Frühere Adressen, jetzt Reiter der Verwaltung
      { path: "/stammdaten", element: <Navigate to="/verwaltung?tab=stammdaten" replace /> },
      { path: "/auflistungen/auslaufend", element: <ExpiringPage /> },
      { path: "/auflistungen/datenqualitaet", element: <DataQualityPage /> },
      { path: "/auflistungen/verlauf", element: <HistoryPage /> },
      { path: "/suche", element: <SearchPage /> },
      { path: "/auflistungen/:reportId", element: <ReportPage /> },
      { path: "/anlage-vertrag", element: <Navigate to="/verwaltung?tab=anlage-vertrag" replace /> },
      { path: "/verwaltung", element: <AdminPage /> },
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
