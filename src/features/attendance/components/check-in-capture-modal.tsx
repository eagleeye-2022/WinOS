"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Building2, Camera, Home, Loader2, LogIn, MapPin, RefreshCw, X } from "lucide-react";
import { lookupPlaceAction, type CheckInLocation } from "../actions/attendance-actions";
import { cn } from "@/lib/utils";

export interface CheckInCapture {
  /** Left out when no location was found before the employee confirmed. */
  location?: CheckInLocation;
  /** URL from POST /api/uploads. */
  photo: string;
}

interface CheckInCaptureModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Called with the uploaded selfie and the GPS fix; should run checkInAction / checkOutAction. Return an error message to show it. */
  onConfirm: (capture: CheckInCapture) => Promise<string | null | void>;
  title?: string;
  /** Wording only — both capture the same photo + location. */
  mode?: "check-in" | "check-out";
  /** Optional content shown above the camera. (Office / Remote is detected from the location, not picked.) */
  extra?: React.ReactNode;
}

type Place = { name: string; address: string };

type LocationState =
  /** `best` is the most accurate reading so far, while waiting for a better one. */
  | { status: "locating"; best?: CheckInLocation }
  /**
   * `place`: undefined while looking up the area name, null when none was found.
   * `workMode`: Office / Remote worked out from the fix (undefined while looking up).
   */
  | { status: "ready"; location: CheckInLocation; place?: Place | null; workMode?: "OFFICE" | "REMOTE" }
  | { status: "error"; message: string };

/**
 * Stop waiting as soon as a reading is this good (metres) — real GPS quality. Anything rougher keeps
 * the watch running (the first readings are usually Wi-Fi / IP guesses) and the best one is used.
 */
const GOOD_ACCURACY_M = 30;
/** How long to wait for the device to improve its fix. */
const LOCATE_TIMEOUT_MS = 10_000;

function formatDistance(m: number): string {
  return `${Math.round(m).toLocaleString("en-IN")} m`;
}

/** Office / Remote, worked out from the location (no manual choice). */
function WorkModeBadge({ workMode }: { workMode?: "OFFICE" | "REMOTE" }) {
  if (!workMode) return null;
  const office = workMode === "OFFICE";
  return (
    <span
      title="Detected from your location"
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold",
        office
          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"
          : "bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300"
      )}
    >
      {office ? <Building2 className="h-3 w-3" /> : <Home className="h-3 w-3" />}
      {office ? "Office" : "Remote"}
    </span>
  );
}

function cameraErrorMessage(err: unknown): string {
  const name = (err as { name?: string } | null)?.name;
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Camera access was blocked. Allow the camera for this site in your browser settings, then try again.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No camera was found on this device.";
  if (name === "NotReadableError") return "The camera is being used by another app. Close it and try again.";
  return "Couldn't start the camera.";
}

function locationErrorMessage(err: GeolocationPositionError): string {
  if (err.code === err.PERMISSION_DENIED) {
    return "Location access was blocked. Allow location for this site in your browser settings, then try again.";
  }
  if (err.code === err.TIMEOUT) return "Getting your location took too long. Try again.";
  return "Couldn't get your location. Check that location services are on.";
}

async function uploadSelfie(blob: Blob): Promise<string> {
  const body = new FormData();
  body.append("file", new File([blob], `checkin-selfie.jpg`, { type: "image/jpeg" }));
  const res = await fetch("/api/uploads", { method: "POST", body });
  const json = (await res.json().catch(() => null)) as { fileUrl?: string; error?: string } | null;
  if (!res.ok || !json?.fileUrl) throw new Error(json?.error || "Couldn't upload the photo.");
  return json.fileUrl;
}

/**
 * Check-in capture: a live selfie from the front camera plus the browser's GPS fix.
 * The photo and the location are both required, for check-in and check-out.
 * Camera and location only work on HTTPS (or localhost).
 */
export function CheckInCaptureModal({ isOpen, onClose, onConfirm, title, mode = "check-in", extra }: CheckInCaptureModalProps) {
  const verb = mode === "check-out" ? "check-out" : "check-in";
  const heading = title ?? (mode === "check-out" ? "Check-out" : "Check-in");
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const watchRef = useRef<number | null>(null);
  const locateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [photo, setPhoto] = useState<{ blob: Blob; preview: string } | null>(null);
  const [locationState, setLocationState] = useState<LocationState>({ status: "locating" });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraReady(false);
  }, []);

  const startCamera = useCallback(async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("This browser can't use the camera here. Open WinOS over HTTPS in a modern browser.");
      return;
    }
    try {
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraReady(true);
    } catch (err) {
      setCameraError(cameraErrorMessage(err));
    }
  }, [stopCamera]);

  const stopLocating = useCallback(() => {
    if (watchRef.current !== null) navigator.geolocation?.clearWatch(watchRef.current);
    watchRef.current = null;
    if (locateTimerRef.current) clearTimeout(locateTimerRef.current);
    locateTimerRef.current = null;
  }, []);

  /** Accepts a fix and looks up its area name (cached server-side, so check-in reuses it). */
  const accept = useCallback(
    (location: CheckInLocation) => {
      stopLocating();
      setLocationState({ status: "ready", location });
      lookupPlaceAction(location)
        .then((found) =>
          setLocationState((s) =>
            s.status === "ready" && s.location === location
              ? { ...s, place: found?.place ?? null, workMode: found?.workMode }
              : s
          )
        )
        .catch(() =>
          setLocationState((s) => (s.status === "ready" && s.location === location ? { ...s, place: null } : s))
        );
    },
    [stopLocating]
  );

  // Watches the position (the first reading is often a coarse Wi-Fi/IP guess) and keeps the best one:
  // done early at ±GOOD_ACCURACY_M, otherwise the best reading after LOCATE_TIMEOUT_MS (however rough).
  const locate = useCallback(() => {
    if (!navigator.geolocation) {
      setLocationState({ status: "error", message: "This browser can't share your location." });
      return;
    }
    stopLocating();
    setLocationState({ status: "locating" });
    let best: CheckInLocation | null = null;

    const settle = () => {
      if (best) accept(best);
      else {
        stopLocating();
        setLocationState({ status: "error", message: "Couldn't get your location. Check that location services are on." });
      }
    };

    watchRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const reading = { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy };
        if (!best || reading.accuracy < Number(best.accuracy)) best = reading;
        if (reading.accuracy <= GOOD_ACCURACY_M) accept(reading);
        else setLocationState({ status: "locating", best });
      },
      (err) => {
        if (err.code === err.TIMEOUT || best) settle();
        else {
          stopLocating();
          setLocationState({ status: "error", message: locationErrorMessage(err) });
        }
      },
      { enableHighAccuracy: true, timeout: LOCATE_TIMEOUT_MS, maximumAge: 0 }
    );
    locateTimerRef.current = setTimeout(settle, LOCATE_TIMEOUT_MS);
  }, [accept, stopLocating]);

  // Start camera + location when opened; release both when closed or unmounted.
  useEffect(() => {
    if (!isOpen) return;
    setPhoto(null);
    setSubmitError(null);
    startCamera();
    locate();
    return () => {
      stopCamera();
      stopLocating();
    };
  }, [isOpen, startCamera, locate, stopCamera, stopLocating]);

  // The <video> is only mounted while there's no photo, so (re)attach the stream once it exists.
  useEffect(() => {
    const video = videoRef.current;
    if (photo || !cameraReady || !video || !streamRef.current) return;
    if (video.srcObject !== streamRef.current) {
      video.srcObject = streamRef.current;
      video.play().catch(() => {});
    }
  }, [photo, cameraReady]);

  useEffect(() => () => (photo ? URL.revokeObjectURL(photo.preview) : undefined), [photo]);

  if (!isOpen) return null;

  const capture = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    // Mirror, so the saved photo matches the preview the person saw.
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        setPhoto({ blob, preview: URL.createObjectURL(blob) });
        stopCamera();
      },
      "image/jpeg",
      0.85
    );
  };

  const retake = () => {
    setPhoto(null);
    startCamera();
  };

  const close = () => {
    stopCamera();
    onClose();
  };

  // Both need the location (Confirm stays disabled until it's found).
  const confirm = async () => {
    if (!photo) return;
    const location = locationState.status === "ready" ? locationState.location : undefined;
    if (!location) return;
    if (locationState.status === "locating") stopLocating();
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const photoUrl = await uploadSelfie(photo.blob);
      const error = await onConfirm({ photo: photoUrl, location });
      if (error) setSubmitError(error);
      else close();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : `The ${verb} failed. Please try again.`);
    } finally {
      setIsSubmitting(false);
    }
  };

  /** Location is compulsory for checking in and checking out. */
  const hasLocation = locationState.status === "ready";
  const canConfirm = Boolean(photo) && !isSubmitting && hasLocation;

  // Portalled to <body>, so it covers the whole screen even when opened from inside the sidebar
  // (whose box would otherwise clip it).
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border bg-card shadow-2xl">
        <div className="flex items-center justify-between border-b px-5 py-4">
          <div>
            <h3 className="text-base font-bold text-foreground">{heading}</h3>
            <p className="text-xs text-muted-foreground">
              A photo and your location are required.
            </p>
          </div>
          <button
            type="button"
            onClick={close}
            className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {extra}

          {/* Camera / captured photo */}
          <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-black">
            {photo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={photo.preview} alt="Your check-in photo" className="h-full w-full object-cover" />
            ) : (
              <video ref={videoRef} playsInline muted className="h-full w-full -scale-x-100 object-cover" />
            )}
            {!photo && !cameraReady && !cameraError && (
              <div className="absolute inset-0 flex items-center justify-center text-white/80">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
            )}
            {cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-sm text-white">
                <Camera className="h-6 w-6 opacity-70" />
                <p>{cameraError}</p>
                <button
                  type="button"
                  onClick={startCamera}
                  className="rounded-lg border border-white/40 px-3 py-1.5 text-xs font-semibold hover:bg-white/10"
                >
                  Try again
                </button>
              </div>
            )}
          </div>

          <div className="flex justify-center">
            {photo ? (
              <button
                type="button"
                onClick={retake}
                disabled={isSubmitting}
                className="inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Retake
              </button>
            ) : (
              <button
                type="button"
                onClick={capture}
                disabled={!cameraReady}
                className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                <Camera className="h-3.5 w-3.5" /> Take photo
              </button>
            )}
          </div>

          {/* Location (required) */}
          <div
            className={cn(
              "flex items-start gap-3 rounded-xl border px-4 py-3 text-xs",
              locationState.status === "error" && "border-rose-300 bg-rose-50 dark:border-rose-900/60 dark:bg-rose-950/30"
            )}
          >
            <MapPin
              className={cn(
                "mt-0.5 h-4 w-4 shrink-0",
                locationState.status === "ready" ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"
              )}
            />
            <div className="min-w-0 flex-1">
              {locationState.status === "locating" && (
                <p className="flex items-center gap-2 text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {locationState.best ? "Improving location accuracy…" : "Getting your location…"}
                </p>
              )}
              {locationState.status === "ready" && (
                <>
                  {locationState.place === undefined ? (
                    <p className="flex items-center gap-2 font-semibold text-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Finding your area…
                    </p>
                  ) : locationState.place ? (
                    <>
                      <p className="flex flex-wrap items-center gap-2 font-semibold text-foreground">
                        {locationState.place.name}
                        <WorkModeBadge workMode={locationState.workMode} />
                      </p>
                      <p className="text-muted-foreground">{locationState.place.address}</p>
                    </>
                  ) : (
                    <p className="flex flex-wrap items-center gap-2 font-semibold text-foreground">
                      Area name not found
                      <WorkModeBadge workMode={locationState.workMode} />
                    </p>
                  )}
                  <p className="mt-0.5 text-muted-foreground">
                    {locationState.location.latitude.toFixed(5)}, {locationState.location.longitude.toFixed(5)}
                    {locationState.location.accuracy !== undefined &&
                      ` · ±${formatDistance(locationState.location.accuracy)}`}
                  </p>
                  {/* Wrong place shown? Take a fresh reading (GPS often sharpens after a few seconds). */}
                  <button
                    type="button"
                    onClick={locate}
                    disabled={isSubmitting}
                    className="mt-1 font-semibold text-blue-600 underline hover:text-foreground disabled:opacity-50 dark:text-blue-400"
                  >
                    Refresh location
                  </button>
                </>
              )}
              {locationState.status === "error" && (
                <>
                  <p className="text-rose-700 dark:text-rose-300">{locationState.message}</p>
                  <p className="mt-0.5 text-muted-foreground">
                    {mode === "check-in" ? "Your location is required to check in." : "Your location is required to check out."}
                  </p>
                  <button type="button" onClick={locate} className="mt-1 font-semibold text-rose-700 underline dark:text-rose-300">
                    Try again
                  </button>
                </>
              )}
            </div>
          </div>

          {submitError && <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{submitError}</p>}
        </div>

        <div className="flex items-center justify-end gap-3 border-t px-5 py-4">
          <button
            type="button"
            onClick={close}
            className="rounded-lg px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-muted"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={!canConfirm}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-emerald-600/60 disabled:hover:bg-emerald-600/60"
          >
            {isSubmitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogIn className="h-3.5 w-3.5" />}
            Confirm {verb}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
