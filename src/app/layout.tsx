import {readVisuals} from "@/modules/site-appearance/service";
import {SiteDecoration} from "@/modules/site-appearance/Atmosphere";
import "@/modules/site-appearance/appearance.css";
import { getDesignAppearance } from "@/shared/theme/design-server";
import { DesignProvider } from "@/shared/theme/design-client";

import type { Metadata } from "next";
import type { ReactNode } from "react";

import { AppShell } from "@/shared/components/shell";

import "./globals.css";
import "@/shared/holiday/holiday.css";
import { holidayOptions } from "@/shared/holiday/config";
import "./redesign.css";
import "@/shared/theme/design-themes.css";
import "@/shared/theme/personal-space.css";
import "@/shared/theme/achievements.css";
import "@/shared/theme/classic.css";

export function generateMetadata(): Metadata {
  const staging = process.env.COMIC_DIARY_DEPLOYMENT_ENV === "staging";
  return {
    title: staging ? "STAGE — Читательский дневник" : "Читательский дневник",
    description: "Личный дневник для чтения и оценки комиксов",
    ...(staging ? { robots: { index: false, follow: false } } : {}),
  };
}

export default async function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
  const appearance = await getDesignAppearance();
  const visuals=await readVisuals();
  const { theme, design, nextEnabled } = appearance;

  return (
    <html lang="ru" data-theme={theme} data-design={design} data-next-design-enabled={String(nextEnabled)}>
      <body className={design === "next" ? "dracoteka-1" : undefined}>
        {process.env.COMIC_DIARY_DEPLOYMENT_ENV === "staging" && (
          <aside aria-label="Тестовая среда" style={{ background: "#7b341e", color: "#fff", padding: "8px 16px", textAlign: "center" }}>
            STAGE · Тестовая среда · Данные тестовые · Письма не отправляются
          </aside>
        )}
        <DesignProvider initial={appearance}><SiteDecoration visuals={visuals}/><AppShell initialTheme={theme} holiday={holidayOptions(process.env)}>
          {children}
        </AppShell></DesignProvider>
      </body>
    </html>
  );
}
