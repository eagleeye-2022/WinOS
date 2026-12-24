"use client";

// DUMMY-PHASE STORE. Lets the Onboarding screens share changes (create candidate → send offer →
// record response → convert → checklist) so the whole flow can be tried before the backend exists.
// Seeded from the server's dummy data, kept in this tab's sessionStorage. Deleted with the mocks:
// the backend replaces each action with a server action + router.refresh().

import { useEffect, useState } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { STATUS_META } from "../onboarding";
import type { Candidate, OnboardingActivity, OnboardingEmployee, OnboardingSnapshot } from "../types";

interface StoreState extends OnboardingSnapshot {
  seeded: boolean;
  seed: (data: OnboardingSnapshot) => void;
  /** Adds or replaces a candidate; a status change is logged in Recent Activity. */
  saveCandidate: (next: Candidate) => void;
  saveEmployee: (next: OnboardingEmployee) => void;
  /** Candidate → JOINED and their new employee record, together. */
  convert: (candidate: Candidate, employee: OnboardingEmployee) => void;
  reset: () => void;
}

const EMPTY: OnboardingSnapshot = { candidates: [], employees: [], activity: [], managers: [] };

function activityFor(prev: Candidate | undefined, next: Candidate): OnboardingActivity | null {
  const at = new Date().toISOString();
  const base = { id: `act-${next.id}-${at}`, person: next.name, at, candidateId: next.id };
  if (!prev) return { ...base, action: "was added as a candidate for", detail: next.offer.position, tone: "blue" };
  if (prev.status === next.status) return null;
  switch (next.status) {
    case "OFFER_SENT":
      return { ...base, action: "was sent an offer for", detail: next.offer.position, tone: "violet" };
    case "ACCEPTED":
      return { ...base, action: "accepted the offer for", detail: next.offer.position, tone: "green" };
    case "DECLINED":
      return { ...base, action: "declined the offer for", detail: next.offer.position, tone: "red" };
    case "JOINED":
      return { ...base, action: "joined as", detail: next.offer.position, tone: "green" };
    default:
      return { ...base, action: `was moved to ${STATUS_META[next.status].label}`, tone: "amber" };
  }
}

const useOnboardingStore = create<StoreState>()(
  persist(
    (set) => ({
      ...EMPTY,
      seeded: false,
      seed: (data) => set({ ...data, seeded: true }),
      saveCandidate: (next) =>
        set((s) => {
          const prev = s.candidates.find((c) => c.id === next.id);
          const act = activityFor(prev, next);
          return {
            candidates: prev ? s.candidates.map((c) => (c.id === next.id ? next : c)) : [next, ...s.candidates],
            activity: act ? [act, ...s.activity] : s.activity,
          };
        }),
      saveEmployee: (next) =>
        set((s) => ({
          employees: s.employees.some((e) => e.id === next.id) ? s.employees.map((e) => (e.id === next.id ? next : e)) : [next, ...s.employees],
        })),
      convert: (candidate, employee) =>
        set((s) => {
          const prev = s.candidates.find((c) => c.id === candidate.id);
          const act = activityFor(prev, candidate);
          return {
            candidates: s.candidates.map((c) => (c.id === candidate.id ? candidate : c)),
            employees: [employee, ...s.employees.filter((e) => e.id !== employee.id)],
            activity: act ? [act, ...s.activity] : s.activity,
          };
        }),
      reset: () => set({ ...EMPTY, seeded: false }),
    }),
    {
      name: "winos:onboarding-dummy",
      storage: createJSONStorage(() => sessionStorage),
      // Bump when the dummy data's shape changes: an older copy is dropped and re-seeded.
      version: 4,
      migrate: () => ({ ...EMPTY, seeded: false }) as unknown as StoreState,
      // Rehydrated in useOnboarding (after mount) so the server render and the first client render match.
      skipHydration: true,
      partialize: (s) => ({ candidates: s.candidates, employees: s.employees, activity: s.activity, managers: s.managers, seeded: s.seeded }),
    }
  )
);

/**
 * Files picked in this tab (dummy uploads) are kept as object URLs — they work until the page is
 * reloaded. `isLiveFile` tells the viewer whether a stored URL can still be shown.
 */
const liveFiles = new Set<string>();

export function rememberFile(file: File): string {
  const url = URL.createObjectURL(file);
  liveFiles.add(url);
  return url;
}

export const isLiveFile = (url: string | null): url is string => Boolean(url && liveFiles.has(url));

/**
 * The Onboarding data for a screen: the server's dummy data on the first render, then this tab's
 * copy (with any changes made on other Onboarding pages).
 */
export function useOnboarding(initial: OnboardingSnapshot) {
  const store = useOnboardingStore();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve(useOnboardingStore.persist.rehydrate()).then(() => {
      if (cancelled) return;
      if (!useOnboardingStore.getState().seeded) useOnboardingStore.getState().seed(initial);
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
    // Seed once per mount; later server data is the same dummy data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const data: OnboardingSnapshot = ready && store.seeded ? store : initial;
  return {
    ...data,
    ready,
    saveCandidate: store.saveCandidate,
    saveEmployee: store.saveEmployee,
    convert: store.convert,
    /** Back to the original dummy data. */
    reset: () => {
      store.reset();
      store.seed(initial);
    },
  };
}
