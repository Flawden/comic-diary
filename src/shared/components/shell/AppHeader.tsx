"use client";

import type { ThemeId } from "@/shared/theme/themes";
import { DesignSwitch, useDesign } from "@/shared/theme/design-client";
import { TeaCup } from "@/shared/components/TeaCup";
import Link from "next/link";
import { ThemeQuickSwitch } from "@/shared/theme/ThemeQuickSwitch";
import { DragonMark } from "@/shared/components/DesignIcon";
import { AppNavigation } from "./AppNavigation";
import { ProfileEntryMenu } from "./ProfileEntryMenu";

export function AppHeader({ initialTheme }: { initialTheme: ThemeId }) {
  const classic = useDesign() === "classic";
  return (
    <header className="tea-header">
      <a href="#main-content" className="skip-link">К содержимому</a>
      <div className="tea-header-inner">
        <Link href={classic ? "/library" : "/"} className="tea-brand" aria-label={classic ? "Белый Дракон — моя библиотека" : "Dracoteka — главная"}>
          <span className="tea-brand-mark">{classic ? <TeaCup/> : <DragonMark />}</span>
          <span className="tea-brand-copy">
            <strong>{classic ? "Белый Дракон" : "Dracoteka"}</strong>
            <span className="tea-brand-caption">{classic ? "Чайная историй" : "Белый Дракон · Чайная историй"}</span>
          </span>
        </Link>
        <AppNavigation />
        <ThemeQuickSwitch initialTheme={initialTheme} />
        <DesignSwitch compact />
        <ProfileEntryMenu />
      </div>
    </header>
  );
}
