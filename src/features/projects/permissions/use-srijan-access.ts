"use client";

import { useEffect, useState } from "react";
import { getMySrijanAccessAction } from "../actions/srijan-permission-actions";
import type { SrijanAccess } from "./client";

/**
 * The signed-in user's Srijan access (see client.ts), shared by every component on the page: one
 * request, reused for 30 s, then fetched again so a changed setting shows without a reload.
 * `null` while loading — srijanAllows() then offers nothing.
 */
const TTL_MS = 30_000;
let cached: { at: number; promise: Promise<SrijanAccess | null> } | null = null;

function loadAccess(): Promise<SrijanAccess | null> {
  if (!cached || Date.now() - cached.at > TTL_MS) {
    const promise = getMySrijanAccessAction().catch(() => null);
    cached = { at: Date.now(), promise };
  }
  return cached.promise;
}

/** Forget the cached access (e.g. after the matrix was edited in this tab). */
export function resetSrijanAccess() {
  cached = null;
}

export function useSrijanAccess(): SrijanAccess | null {
  const [access, setAccess] = useState<SrijanAccess | null>(null);
  useEffect(() => {
    let alive = true;
    loadAccess().then((a) => {
      if (alive) setAccess(a);
    });
    return () => {
      alive = false;
    };
  }, []);
  return access;
}
