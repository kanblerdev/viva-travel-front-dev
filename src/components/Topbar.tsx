"use client";

import Link from "next/link";
import { Icon } from "./Icon";
import { MobileMenuButton } from "./MobileMenuButton";
import { useSession } from "@/lib/auth/AuthProvider";
import { USER_ROLE_LABEL } from "@/lib/domain/enums";
import type { ReactNode } from "react";

/**
 * Miga de pan · hallazgo `G4`.
 *
 * `href` la convierte en enlace. Antes ninguna lo era: desde el detalle de una
 * venta la única salida al listado era el menú lateral, y el botón "Volver"
 * solo existía en la pantalla de error.
 */
type Crumb = { label: string; href?: string; current?: boolean };

type Props = {
  crumbs: Crumb[];
  rightExtras?: ReactNode;
};

/** Barra superior. Cada listado trae su propio buscador junto a los filtros. */
export function Topbar({ crumbs, rightExtras }: Props) {
  const { user } = useSession();

  return (
    <div className="topbar">
      <MobileMenuButton />
      <div className="crumbs">
        {crumbs.map((c, i) => (
          <span
            key={i}
            className={i < crumbs.length - 1 ? "crumb-prev" : undefined}
            style={{ display: "inline-flex", alignItems: "center", gap: 10 }}
          >
            {c.current ? (
              <b>{c.label}</b>
            ) : c.href ? (
              <Link href={c.href} className="crumb-link">
                {c.label}
              </Link>
            ) : (
              <span>{c.label}</span>
            )}
            {i < crumbs.length - 1 && <span className="sep">›</span>}
          </span>
        ))}
      </div>
      <div className="grow" />
      {rightExtras && <span className="topbar-extras">{rightExtras}</span>}
      <button type="button" className="iconbtn topbar-bell" aria-label="Notificaciones">
        <Icon name="bell" />
        <span className="bullet" />
      </button>
      <div className="userpill">
        <div className="av">{user?.initials ?? "··"}</div>
        <div className="who">
          {user?.fullName ?? "Cargando…"}
          <span>{user ? USER_ROLE_LABEL[user.role] : ""}</span>
        </div>
      </div>
    </div>
  );
}
