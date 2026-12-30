import { cookies } from "next/headers";
import { resolveTheme, THEME_COOKIE } from "@/shared/theme/themes";

import type { Metadata } from "next";
import type { ReactNode } from "react";

import { AppShell } from "@/shared/components/shell";

import "./globals.css";
import "@/shared/holiday/holiday.css";
import { holidayOptions } from "@/shared/holiday/config";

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
  const theme = resolveTheme((await cookies()).get(THEME_COOKIE)?.value);

  return (
    <html lang="ru" data-theme={theme}>
      <body>
        {process.env.COMIC_DIARY_DEPLOYMENT_ENV === "staging" && (
          <aside aria-label="Тестовая среда" style={{ background: "#7b341e", color: "#fff", padding: "8px 16px", textAlign: "center" }}>
            STAGE · Тестовая среда · Данные тестовые · Письма не отправляются
          </aside>
        )}
        <AppShell holiday={holidayOptions(process.env)}>
          {children}
        </AppShell>
      </body>
    </html>
  );
}
