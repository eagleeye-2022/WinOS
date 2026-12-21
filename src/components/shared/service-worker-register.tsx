"use client";

import { useEffect } from "react";

/**
 * Registers `/sw.js` (offline fallback page only; see the file) so WinOS can be installed as a PWA.
 * Production only: in `next dev` a service worker would just get in the way of hot reload.
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .catch((err) => console.warn("Service worker registration failed:", err));
  }, []);
  return null;
}
