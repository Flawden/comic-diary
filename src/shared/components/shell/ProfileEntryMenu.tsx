"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { UserAvatar } from "@/shared/components/UserAvatar";
import type { PublicAppearance } from "@/modules/appearance/policy";
import styles from "./ProfileEntryMenu.module.css";

function ProfileIcon() {
  return <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2Z"/></svg>;
}

/**
 * The public header retains the original profile link for regular readers.
 * Staff receive two destinations inside the same 44px icon, without making
 * the already compact mobile navigation wider.
 *
 * Visibility is a UI hint only: /admin enforces its own server-side access.
 */
export function ProfileEntryMenu() {
  const pathname = usePathname();
  const [profile, setProfile] = useState<{
    canAccessWorkspace: boolean;
    avatar: { name: string; appearance: PublicAppearance | null } | null;
  }>({ canAccessWorkspace: false, avatar: null });
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  // Reload after navigation and uploads, without replacing an in-flight response
  // with an earlier session's profile.
  useEffect(() => {
    let controller: AbortController | undefined;
    function refresh() {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      void (async () => {
        try {
          const response = await fetch("/api/account/workspace-access", {
            credentials: "same-origin", cache: "no-store", signal: request.signal,
          });
          if (!response.ok) return;
          const data = await response.json() as typeof profile;
          if (!request.signal.aborted) {
            setProfile({ canAccessWorkspace: data.canAccessWorkspace === true, avatar: data.avatar ?? null });
          }
        } catch {
          // Keep the ordinary profile link usable if the check is unavailable.
        }
      })();
    }
    refresh();
    window.addEventListener("account-appearance-updated", refresh);
    return () => {
      controller?.abort();
      window.removeEventListener("account-appearance-updated", refresh);
    };
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const closeEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeEscape);
    };
  }, [open]);

  const icon = profile.avatar
    ? <UserAvatar name={profile.avatar.name} appearance={profile.avatar.appearance} size={40} loading="eager" />
    : <ProfileIcon />;

  return (
    <div className={styles.root} ref={rootRef}>
      {profile.canAccessWorkspace ? (
        <>
          <button
            ref={triggerRef}
            type="button"
            className={`tea-account ${styles.trigger}`}
            aria-label="Меню профиля и управления"
            title="Меню профиля и управления"
            aria-expanded={open}
            aria-controls="public-profile-workspace-menu"
            onClick={() => setOpen(value => !value)}
          >
            {icon}
          </button>
          {open && (
            <nav id="public-profile-workspace-menu" aria-label="Действия профиля" className={styles.menu}>
              <Link href="/admin" className={styles.item} onClick={() => setOpen(false)}>Панель управления</Link>
              <Link href="/account" className={styles.item} onClick={() => setOpen(false)}>Личный профиль</Link>
            </nav>
          )}
        </>
      ) : (
        <Link href="/account" className={`tea-account ${styles.trigger}`} aria-label="Профиль и оформление" title="Профиль и оформление">
          {icon}
        </Link>
      )}
    </div>
  );
}
