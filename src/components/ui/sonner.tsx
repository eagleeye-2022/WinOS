"use client";

import { useTheme } from "next-themes";
import { Toaster as Sonner, type ToasterProps } from "sonner";

/**
 * Sonner toasts, following the app theme. Mounted once in the root layout (top left). The older
 * bottom-right toasts in components/shared/toast are a separate system and still used elsewhere.
 */
export function SonnerToaster(props: ToasterProps) {
  const { resolvedTheme } = useTheme();
  return (
    <Sonner
      theme={resolvedTheme === "dark" ? "dark" : "light"}
      position="top-left"
      richColors
      closeButton
      toastOptions={{ className: "font-sans text-xs" }}
      {...props}
    />
  );
}
