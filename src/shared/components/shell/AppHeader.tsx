import type { ThemeId } from "@/shared/theme/themes";
import Link from "next/link";
import { ThemeQuickSwitch } from "@/shared/theme/ThemeQuickSwitch";
import { DragonMark } from "@/shared/components/DesignIcon";
import { AppNavigation } from "./AppNavigation";
import { ProfileEntryMenu } from "./ProfileEntryMenu";

export function AppHeader({ initialTheme }: { initialTheme: ThemeId }) {
  return (
    <header className="tea-header">
      <a href="#main-content" className="skip-link">К содержимому</a>
      <div className="tea-header-inner">
        <Link href="/" className="tea-brand" aria-label="Dracoteka — главная">
          <span className="tea-brand-mark"><DragonMark /></span>
          <span className="tea-brand-copy">
            <strong>Dracoteka</strong>
            <span className="tea-brand-caption">Белый Дракон · Чайная историй</span>
          </span>
        </Link>
        <AppNavigation />
        <ThemeQuickSwitch initialTheme={initialTheme} />
        <ProfileEntryMenu />
      </div>
    </header>
  );
}
