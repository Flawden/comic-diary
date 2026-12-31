"use client";

import type { ThemeId } from "@/shared/theme/themes";
import { usePathname } from "next/navigation";
import { useRef, type ReactNode } from "react";
import { useHolidayPreferences } from "@/shared/holiday/preference-client";
import { HolidaySnow } from "@/shared/holiday/HolidaySnow";
import { isHolidayPage, type HolidayOptions } from "@/shared/holiday/config";
import { AppHeader } from "./AppHeader";
import { PageContainer } from "./PageContainer";

export function AppShell({ children, initialTheme, holiday = { snow: false, garland: false } }: { children: ReactNode; initialTheme: ThemeId; holiday?: HolidayOptions }) {
  const pathname = usePathname();
  const root = useRef<HTMLDivElement>(null), settings = useHolidayPreferences();
  const isAdmin = pathname === "/admin" || pathname.startsWith("/admin/");

  // The /admin route tree renders its own authorized, responsive workspace.
  // Public pages retain the existing reader header and page container.
  if (isAdmin) return <>{children}</>;

  const seasonal = isHolidayPage(pathname);
  return (
    <div ref={root} className="holiday-public" data-holiday-garland={seasonal && holiday.garland && settings.garland ? "true" : undefined}>
      <AppHeader initialTheme={initialTheme} />
      <PageContainer>{children}</PageContainer>
      {seasonal && (holiday.snow || holiday.garland) && <HolidaySnow options={holiday} settings={settings} root={root} />}
    </div>
  );
}
