"use client";

import { useCallback, useSyncExternalStore } from "react";

const CHANGED = "vt-pinned-view";

function subscribe(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener(CHANGED, notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(CHANGED, notify);
  };
}

/** Con el almacenamiento bloqueado por el navegador, simplemente no hay vista fijada. */
function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * Vista que cada persona deja fija para abrir una pantalla.
 *
 * Vive en el navegador y no en el servidor: es una comodidad de quien mira, y
 * la clave lleva el usuario porque en una sucursal se comparte la computadora.
 */
export function usePinnedView(screen: string, userId: string | undefined) {
  const key = `vt-view:${screen}:${userId ?? ""}`;
  const pinned = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => null,
  );

  const pin = useCallback(
    (view: string | null) => {
      try {
        if (view === null) window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, view);
      } catch {
        return;
      }
      window.dispatchEvent(new Event(CHANGED));
    },
    [key],
  );

  return { pinned, pin };
}
