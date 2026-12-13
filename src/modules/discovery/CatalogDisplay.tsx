"use client";

import { useState, type ReactNode } from "react";
import { DesignIcon } from "@/shared/components/DesignIcon";

export function CatalogDisplay({ children }: { children: ReactNode }) {
  const [list, setList] = useState(false);
  return <div className={list ? "catalog-display catalog-view-list" : "catalog-display"}>
    <div className="catalog-view-switch" role="group" aria-label="Вид каталога">
      <button type="button" aria-label="Карточки" aria-pressed={!list} onClick={() => setList(false)}><DesignIcon name="grid" /></button>
      <button type="button" aria-label="Список" aria-pressed={list} onClick={() => setList(true)}><svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M8 5h14M8 12h14M8 19h14M2 5h2M2 12h2M2 19h2" /></svg></button>
    </div>{children}
  </div>;
}
