"use client";

import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/Icon";

/*
 * Piezas que comparten los diálogos de Ventas y del expediente · `D3`.
 *
 * Vivían dentro de `app/(app)/ventas/modals.tsx`, así que el expediente tenía
 * que cruzar carpetas de ruta para alcanzarlas.
 */

/**
 * Hoy, en la zona del usuario · hallazgo `E2`.
 *
 * `toISOString()` da la fecha en UTC: después de las 18:00 en El Salvador ya
 * devuelve el día siguiente, y el abono nacía con un comprobante fechado
 * mañana. El backend ahora lo rechaza, así que el valor por defecto tenía que
 * dejar de producirlo.
 */
function localDate(date: Date): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export const todayLocal = localDate(new Date());

const BUSINESS_DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/El_Salvador",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/**
 * Día del calendario (`YYYY-MM-DD`) de un instante del API, en hora de El
 * Salvador: lo que necesita un `<input type="date">` para precargarse.
 *
 * Cortar el ISO con `.slice(0, 10)` da el día en UTC. La fecha límite de pago
 * se guarda como el FIN del día en El Salvador (`…T05:59:59.999Z` del día
 * siguiente), así que el corte mostraba un día de más y cada guardado de la
 * venta la corría un día hacia adelante.
 */
export function calendarDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : BUSINESS_DATE.format(date);
}

/** Título con icono, para el `Modal` compartido que solo recibe un nodo. */
export function DialogTitle({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <>
      <Icon name={icon} style={{ color: "var(--orange)" }} />
      {children}
    </>
  );
}
