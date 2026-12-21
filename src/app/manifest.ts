import type { MetadataRoute } from "next";

/** Web app manifest: makes WinOS installable (Add to Home Screen / Install app). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "WinOS",
    short_name: "WinOS",
    description: "Eagle Eye Digital team operations: standups, reports, Pulse, Srijan and Setu.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
