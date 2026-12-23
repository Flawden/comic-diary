import { achievementsEnabled, ownAwards } from "@/modules/achievements/service";
import { AchievementShelf } from "@/modules/achievements/AchievementShelf";
import { ownReaderProfile, personalGenres, personalEnabled, favoriteBooks, readingHistory } from '@/modules/personal/service';
import { readingStreak, readerAchievements } from '@/modules/personal/policy';
import { ReaderProfileForm } from '@/modules/personal/ReaderProfileForm';
import { FavoriteButton } from '@/modules/personal/FavoriteButton';
import { CoverImage } from '@/shared/components/media';
import { DesignIcon } from '@/shared/components/DesignIcon';
import {AvatarSettings} from './AvatarSettings';
import {ownAppearance} from '@/modules/appearance/service';
import Link from "next/link";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getActivationState } from "@/modules/auth/registration-activation-policy";
import { legacyVerificationEnabled, legacyVerificationRequestEnabled } from "@/modules/auth/verification-purpose";
import { AccountEmailVerificationForm } from "./AccountEmailVerificationForm";
import { DiaryExport } from "./DiaryExport";
import { getDesignAppearance } from "@/shared/theme/design-server";
import { DesignSwitch } from "@/shared/theme/design-client";
import { getUserReadingStats } from "@/modules/library/queries/get-user-reading-stats";
import { ReadingStats } from "./ReadingStats";
import { ThemeSelector } from "./ThemeSelector";
import { LogoutButton } from "./LogoutButton";
import { hasPermission } from "@/modules/auth/permissions";

import {
  redirect,
} from "next/navigation";

import {
  getCurrentUser,
} from "@/modules/auth/request-identity";

import {
  AccountPasswordForm,
} from "./AccountPasswordForm";

import {
  AccountProfileForm,
} from "./AccountProfileForm";

export const dynamic =
  "force-dynamic";

function roleLabel(
  role:
    | "USER"
    | "EDITOR"
    | "ADMIN",
): string {
  switch (role) {
    case "ADMIN":
      return "Администратор";

    case "EDITOR":
      return "Редактор";

    default:
      return "Пользователь";
  }
}

export default async function AccountPage({searchParams}: {searchParams:Promise<{favoritesPage?:string|string[]}>}) {
  const rawPage=(await searchParams).favoritesPage;
  const expandedFavorites=rawPage!==undefined;
  const requestedPage=typeof rawPage==='string'?Number(rawPage):1;
  const favoritePage=Number.isSafeInteger(requestedPage)&&requestedPage>0?Math.min(requestedPage,10000):1;
  const user =
    await getCurrentUser();

  if (!user) {
    redirect(
      "/login?next=%2Faccount",
    );
  }

  const [stats,appearance,profile,genres,favorites,activity] = await Promise.all([getUserReadingStats(user.id),ownAppearance(user.id),ownReaderProfile(user.id),personalGenres(),favoriteBooks(user.id,expandedFavorites?24:8,expandedFavorites?(favoritePage-1)*24:0),readingHistory(user.id)]);
  const earnedAwards = await ownAwards(user.id);
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const streak=readingStreak(activity.days,today);
  const awards=readerAchievements(stats.main+stats.specials,stats.completed,streak.best);
  const [account] = await db.select({ isActive: users.isActive, emailVerifiedAt: users.emailVerifiedAt,
      verificationRequiredAt: users.verificationRequiredAt }).from(users).where(eq(users.id, user.id));
  const verificationState = account ? getActivationState(account) : null;
  const { theme } = await getDesignAppearance();

  return (
    <div className="reader-page account-page fantasy-account personal-account">
      <header className="personal-profile-hero">
        <AvatarSettings name={user.displayName || "Читатель"} initial={appearance} mode="avatar"/>
        <div><p className="design-eyebrow">{roleLabel(user.role)} · Ваша чайная</p><h1>{user.displayName || "Читатель"}</h1><p>{profile.bio || "Между строк ждут новые миры."}</p><div className="personal-genre-tags">{genres.filter(g=>profile.genres.includes(g.id)).map(g=><span key={g.id}><DesignIcon name="leaf" />{g.name}</span>)}</div><a className="design-text-link" href={personalEnabled()?"#profile-edit":"#account-name"}>Редактировать профиль →</a></div>
      </header>
      <nav className="personal-tabs" aria-label="Разделы профиля"><a href="#account-diary">Статистика</a><a href="#reading-history">История чтения</a><a href="#profile-favorites">Избранное</a><a href="#profile-achievements">Достижения</a><Link href="/account/frames">Коллекция рамок</Link><a href="#appearance">Оформление</a><a href="#account-settings">Настройки</a></nav>
      <div className="account-layout">
        <aside className="account-identity reader-panel">
          <h2>Личное пространство</h2><nav className="profile-side-nav" aria-label="Мои разделы"><Link href="/library"><DesignIcon name="book" />Моя библиотека</Link><a href="#reading-history"><DesignIcon name="clock" />История чтения</a><a href="#profile-favorites"><DesignIcon name="bookmark" />Избранное</a><a href="#profile-achievements"><DesignIcon name="star" />Достижения</a><a href="#account-settings"><DesignIcon name="grid" />Настройки</a></nav>
          <p className="account-email">{user.email}</p>
          <p className="reader-eyebrow">{roleLabel(user.role)}</p>
          <details id="account-name" className="account-edit-name"><summary>Изменить имя</summary><AccountProfileForm initialDisplayName={user.displayName} /></details>
          {(["EDIT_SHARED_CATALOG", "ADMIN_USERS", "RUN_BULK_IMPORT", "ADMIN_SECURITY"] as const).some(permission => hasPermission(user.role, permission)) ? <Link href="/admin" className="tea-outline">Панель управления →</Link> : null}
          {user.role === "ADMIN" && <Link href="/admin/invitations#site-access-title" className="tea-outline">Регистрация и доступ →</Link>}
          <LogoutButton />
        </aside>
        <div className="account-content">
          <div className="profile-dashboard">
            <div id="account-diary"><ReadingStats stats={stats} /></div>
            <section className="personal-panel profile-streak"><h2><DesignIcon name="leaf" />Серия чтения</h2><strong className="profile-streak-number">{streak.current}<span>дней подряд</span></strong><p>Лучшая серия: {streak.best} дней</p><div className="profile-week">{Array.from({length:7},(_,i)=>{const day=new Date(Date.parse(today+'T12:00:00Z')-(6-i)*86400000).toISOString().slice(0,10);return <span key={day} title={day} className={activity.days.includes(day)?'is-read':''}>{new Intl.DateTimeFormat('ru',{weekday:'short',timeZone:'UTC'}).format(new Date(day+'T12:00:00Z'))}<b>{activity.days.includes(day)?'✓':'·'}</b></span>;})}</div><p>Считаем дни с сохранёнными отметками прочтения глав по московскому времени. Сегодняшний день ещё можно продолжить.</p></section>
            <section id="profile-achievements" className="personal-panel"><h2><DesignIcon name="star" />Достижения</h2>{achievementsEnabled()?<AchievementShelf initial={earnedAwards}/>:(<div className="profile-awards">{awards.map(award=><article key={award.id} className={award.value>=award.goal?'is-earned':''}><DesignIcon name={award.id==='week'?'leaf':'book'} /><div><h3>{award.title}</h3><p>{award.description}</p><progress max={award.goal} value={Math.min(award.goal,award.value)} aria-label={award.title}/><small>{award.value>=award.goal?'Получено':`${award.value} / ${award.goal}`}</small></div></article>)}</div>)}</section>
            <section id="profile-favorites" className="personal-panel"><h2><DesignIcon name="bookmark" />Избранные произведения</h2><div className="profile-favorite-books">{favorites.map(book=><article key={book.id}><Link href={`/comics/${book.slug}`}><CoverImage src={book.cover_url} mobileSrc={book.cover_mobile} alt="" fallback=""/><h3>{book.title}</h3></Link><FavoriteButton comicId={book.id} selected compact/></article>)}</div>{favorites.length===0&&<p>Нажмите сердечко у произведения, чтобы сохранить его здесь. Избранное не меняет статус чтения.</p>}{!expandedFavorites&&profile.favorites.length>8&&<Link className="design-text-link" href="/account?favoritesPage=1#profile-favorites">Все избранные ({profile.favorites.length}) →</Link>}{expandedFavorites&&<nav className="personal-favorite-pagination" aria-label="Страницы избранного">{favoritePage>1&&<Link href={`/account?favoritesPage=${favoritePage-1}#profile-favorites`}>← Назад</Link>}<span>Страница {favoritePage}</span>{favoritePage*24<profile.favorites.length&&<Link href={`/account?favoritesPage=${favoritePage+1}#profile-favorites`}>Далее →</Link>}</nav>}<Link className="design-text-link" href="/library?favorites=1">Избранное на моей полке →</Link></section>
            <section id="reading-history" className="personal-panel"><h2><DesignIcon name="clock" />История чтения</h2><p>Последние 30 сохранённых отметок глав. Снятая отметка перестаёт учитываться.</p><ol className="profile-history">{activity.history.map((event,i)=><li key={`${event.slug}:${i}`}><DesignIcon name="book" /><div><Link href={`/comics/${event.slug}`}>{event.title}</Link><span>{[event.display_code,event.chapter_title].filter(Boolean).join(' · ')}</span><time dateTime={event.read_at.toISOString()}>{new Intl.DateTimeFormat('ru',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Moscow'}).format(event.read_at)}</time></div></li>)}</ol>{activity.history.length===0&&<p>Здесь появятся главы, которые вы отметите прочитанными — вручную или после последовательного чтения.</p>}</section>
            <section className="personal-panel profile-security"><h2><DesignIcon name="grid" />Безопасность аккаунта</h2><p>Электронная почта <strong>{verificationState==='verified'?'Подтверждена':'Не подтверждена'}</strong></p><a href="#account-password">Изменить пароль →</a><a href="#account-settings">Экспорт и управление данными →</a></section>
          </div>
          {personalEnabled()&&<section id="profile-edit" className="personal-panel"><h2>О себе и любимых историях</h2><ReaderProfileForm initial={profile} genres={genres}/></section>}
          <div id="appearance"><section className="reader-panel"><h2>Рамки аватара</h2><p>Все полученные награды и условия новых рамок.</p><Link className="design-button" href="/account/frames">Коллекция рамок</Link></section><DesignSwitch/><ThemeSelector initialTheme={theme} /></div>
          <section id="account-settings" className="reader-panel account-settings">
            <h2>Настройки и данные</h2>
            {legacyVerificationEnabled(process.env) && verificationState === "legacy_unverified" && <AccountEmailVerificationForm requestEnabled={legacyVerificationRequestEnabled(process.env)} />}
            {verificationState === "verified" && <p className="mt-4 text-sm">Почта подтверждена</p>}
            <details><summary>Скачать дневник <span>Статусы, оценки и заметки</span></summary><DiaryExport /></details>
            <details id="account-password"><summary>Изменить пароль</summary>
              <p className="mt-4 text-sm text-[var(--text-secondary)]">Потребуется текущий пароль. После смены пароля вход на других устройствах завершится.</p>
              <AccountPasswordForm />
            </details>
            <Link href="/account/delete" className="tea-outline mt-5">Удалить мой аккаунт…</Link>
          </section>
        </div>
      </div>
    </div>
  );
}
