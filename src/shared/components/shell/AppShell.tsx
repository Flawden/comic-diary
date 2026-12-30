"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { AppHeader } from "./AppHeader";
import { PageContainer } from "./PageContainer";
import { HolidaySnow } from "@/shared/holiday/HolidaySnow";
import { isHolidayPage, type HolidayOptions } from "@/shared/holiday/config";

export function AppShell({ children, holiday = { snow: false, garland: false } }: { children: ReactNode; holiday?: HolidayOptions }) {
  const pathname = usePathname();
  const isAdmin = pathname === "/admin" || pathname.startsWith("/admin/");

  // The /admin route tree renders its own authorized, responsive workspace.
  // Public pages retain the existing reader header and page container.
  if (isAdmin) return <>{children}</>;

  const seasonal = isHolidayPage(pathname);
  return (
    <div className="holiday-public" data-holiday-garland={seasonal && holiday.garland ? "true" : undefined}>
      <AppHeader />
      <PageContainer>{children}</PageContainer>
      {seasonal && holiday.snow && <HolidaySnow />}
    </div>
  );
}
