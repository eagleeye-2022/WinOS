"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { Download, Share, X } from "lucide-react";

/** Chromium's install event (not in the DOM typings). */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/** After ✕ the toast stays away this long, then asks again. */
const DISMISS_KEY = "winos-install-toast-dismissed-at";
const DISMISS_FOR_MS = 7 * 24 * 60 * 60 * 1000;

function isInstalled() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function recentlyDismissed() {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY));
    return Number.isFinite(at) && at > 0 && Date.now() - at < DISMISS_FOR_MS;
  } catch {
    return false;
  }
}

function isIosSafari() {
  const ua = navigator.userAgent;
  const iOS = /iPad|iPhone|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
  return iOS && !/CriOS|FxiOS|EdgiOS/.test(ua);
}

/**
 * Bottom-left "Install WinOS" toast. Chrome / Edge / Android: the Install button opens the
 * browser's own install dialog (`beforeinstallprompt`). iOS Safari has no such dialog, so it shows
 * the Share → Add to Home Screen steps instead. Hidden once installed; ✕ hides it for 7 days.
 */
export function InstallAppToast() {
  const [promptEvent, setPromptEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [ios, setIos] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (isInstalled() || recentlyDismissed()) return;

    const onPrompt = (e: Event) => {
      e.preventDefault(); // keep the browser's own mini-bar away; we show our toast instead
      setPromptEvent(e as BeforeInstallPromptEvent);
      setOpen(true);
    };
    const onInstalled = () => {
      setPromptEvent(null);
      setOpen(false);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);

    let iosTimer: ReturnType<typeof setTimeout> | undefined;
    if (isIosSafari()) {
      iosTimer = setTimeout(() => {
        setIos(true);
        setOpen(true);
      }, 0);
    }

    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
      if (iosTimer) clearTimeout(iosTimer);
    };
  }, []);

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      /* private mode: it just shows again next visit */
    }
    setOpen(false);
  };

  const install = async () => {
    if (!promptEvent) return;
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    setPromptEvent(null); // the event can only be used once
    if (outcome === "accepted") setOpen(false);
    else dismiss();
  };

  if (!open || (!promptEvent && !ios)) return null;

  return (
    <div
      role="dialog"
      aria-label="Install WinOS"
      className="fixed bottom-5 left-5 z-[9998] flex w-[calc(100%-2.5rem)] max-w-sm animate-in fade-in slide-in-from-bottom-3 items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5 text-foreground shadow-[0_50px_120px_-8px_rgba(0,0,0,0.9),0_28px_60px_-6px_rgba(0,0,0,0.75),0_12px_24px_-2px_rgba(0,0,0,0.55),0_4px_8px_rgba(0,0,0,0.4),0_0_0_1px_rgba(0,0,0,0.15)]"
    >
      <Image
        src="/icons/icon-192.png"
        alt="WinOS"
        width={32}
        height={32}
        className="shrink-0 rounded-md border border-border"
      />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold leading-tight">Install WinOS</p>
        <p className="truncate text-xs leading-snug text-muted-foreground">
          {ios ? (
            <>
              Tap <Share size={11} className="inline -mt-0.5" /> Share → Add to Home Screen
            </>
          ) : (
            "Desktop Application"
          )}
        </p>
      </div>
      {!ios && (
        <button
          type="button"
          onClick={install}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
        >
          <Download size={14} />
          Install
        </button>
      )}
      <button
        type="button"
        onClick={dismiss}
        aria-label="Close"
        className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <X size={16} />
      </button>
    </div>
  );
}
