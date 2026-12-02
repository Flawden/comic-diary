"use client";

import Link from "next/link";
import { useNotes } from "@/modules/teahouse-notes/use-notes";
import type { TeahouseNote } from "@/modules/teahouse-notes/policy";

type CatalogEditorialRailProps = {
  notes: TeahouseNote[];
  serverNow: number;
  readingNow: { title: string; href: string } | null;
  unreadTitles: number | null;
};

export function CatalogEditorialRail({ readingNow, unreadTitles, notes, serverNow }: CatalogEditorialRailProps) {
  const { note, index: activeIndex, total } = useNotes(notes, serverNow);

  return (
    <aside className="catalog-editorial-rail" aria-label="Продолжение чтения, новые главы и записки чайной">
      <div className="catalog-editorial-rail-top">
        <span className="catalog-editorial-rail-symbol" aria-hidden="true">✧</span>
        <p className="catalog-editorial-rail-kicker">Записки чайной</p>
        <span className="catalog-editorial-rail-ornament" aria-hidden="true" />
      </div>

      <section className="catalog-rail-reader" aria-label="Продолжить чтение">
        <p className="catalog-editorial-rail-kicker">На вашем столике</p>
        {readingNow ? (
          <Link className="catalog-rail-action" href={readingNow.href}>
            <span>Продолжить читать</span>
            <strong>{readingNow.title}</strong>
          </Link>
        ) : (
          <p className="catalog-rail-subtle">Выберите историю — мы сохраним её на вашей полке.</p>
        )}
      </section>

      <section className="catalog-rail-updates" aria-label="Непрочитанные главы">
        <p className="catalog-editorial-rail-kicker">Новые главы</p>
        {unreadTitles === null ? (
          <p className="catalog-rail-subtle">Войдите, чтобы отслеживать новые главы.</p>
        ) : (
          <p className="catalog-rail-subtle">
            {unreadTitles === 0
              ? "Пока нет историй с непрочитанными главами."
              : `Историй с непрочитанными главами: ${unreadTitles}`}
          </p>
        )}
        <Link className="catalog-rail-link" href={unreadTitles === null ? "/login?next=%2Fupdates" : "/updates"}>
          {unreadTitles === null ? "Войти" : "Посмотреть обновления"}
        </Link>
      </section>

      {note && <div key={note.id} className="catalog-editorial-rail-copy" aria-live="off">
        <p className="catalog-editorial-rail-index">
          ЗАПИСКА {String(activeIndex + 1).padStart(2, "0")} / {String(total).padStart(2, "0")}
        </p>
        <h2>{note.title}</h2>
        <p className="teahouse-note-body">{note.body}</p>
      </div>}

      <div className="catalog-editorial-rail-bottom">
        <span className="catalog-editorial-rail-divider" aria-hidden="true" />
        <p>Налейте чаю. История найдётся.</p>
      </div>
    </aside>
  );
}