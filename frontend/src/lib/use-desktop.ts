"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => undefined;

const getSnapshot = () =>
  typeof window === "undefined" ? false : Boolean(window.nyawit);

const getServerSnapshot = () => false;

export function useIsDesktop(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}