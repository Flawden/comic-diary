"use client";
import Link from "next/link";
import { useDesign } from "@/shared/theme/design-client";
import { usePathname } from "next/navigation";
import { HeaderCatalogSearch } from "./HeaderCatalogSearch";

const items = [
  { href: "/teahouse", label: "Чайная", path: "M3 9h13v7a6 6 0 0 1-12 0V9Zm13 1h3a3 3 0 0 1 0 6h-3M3 22h15M8 6c-4-3 3-3 0-6" },
  { href: "/", label: "Главная", path: "m3 10 9-7 9 7v11h-6v-7H9v7H3z" },
  { href: "/library", label: "Библиотека", path: "M4 4h5v16H4z M10 4h5v16h-5z M17 5l3-1 3 15-3 1z" },
  { href: "/catalog", label: "Каталог", path: "M3 4h7v16H3z M10 4h7v16h-7z M17 7h4v13h-4z M5 8h3 M12 8h3 M19 11v5" },
  { href: "/updates", label: "Обновления", path: "M4 5h16v14H4z M8 2v6 M16 2v6 M4 10h16 M8 14h3" },
];
export function AppNavigation() {
  const pathname = usePathname();
  const classic = useDesign() === "classic";
  const shown = classic ? [items[3], {...items[2],label:"Дневник"},items[4],items[0]] : items;
  return <nav aria-label="Основная навигация" className="tea-navigation">
    <div className="tea-navigation-items">
      {shown.map((item) => {
        const active = item.href === "/" ? pathname === "/" : (classic && item.href==="/catalog" ? pathname==="/"||pathname==="/catalog"||pathname.startsWith("/comics/") : pathname === item.href || pathname.startsWith(`${item.href}/`));
        return <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined} className={`tea-nav-link ${active ? "is-active" : ""}`}>
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={item.path} /></svg><span className="tea-nav-label">{item.label}</span>
        </Link>;
      })}
      <HeaderCatalogSearch />
    </div>
  </nav>;
}
