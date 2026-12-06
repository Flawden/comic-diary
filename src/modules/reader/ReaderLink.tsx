import Link from 'next/link';
import Image from 'next/image';
import type { ReactNode } from 'react';
import { pool } from '@/db';
import { enabled } from './service';
import { chooseScene, pagePercent, safeSource } from '@/modules/whole-comic/policy';
export async function ReaderLink({ comicId, viewerId, children }: {
    comicId: number;
    viewerId: number | null;
    children: ReactNode;
}) {
    if (!enabled())
        return children;
    const r = await pool.query("SELECT e.id,(SELECT source_url FROM comics WHERE id=s.comic_id) source_url,(SELECT cover_url FROM comics WHERE id=s.comic_id) cover_url,(SELECT count(*)::int FROM reader_pages WHERE edition_id=e.id) total,coalesce(p.completed,0) completed,c.page_id FROM comic_reading_settings s JOIN reader_editions e ON e.id=s.published_reader_edition_id AND e.comic_id=s.comic_id LEFT JOIN reader_progress p ON p.edition_id=e.id AND p.user_id=$2 LEFT JOIN reader_cursors c ON c.edition_id=e.id AND c.user_id=$2 WHERE s.comic_id=$1 AND s.mode='WHOLE' AND e.state='PUBLISHED'", [comicId, viewerId]);
    const row = r.rows[0];
    if (!row)
        return children;
    const scenes = (await pool.query('SELECT threshold,desktop,mobile,wide FROM whole_comic_scenes WHERE comic_id=$1', [comicId])).rows;
    const scene = chooseScene(scenes, row.completed, row.total), percent = pagePercent(row.completed, row.total);
    const art=scene?.desktop??row.cover_url,source=safeSource(row.source_url);
    return <section className="whole-story" data-internal-reader-card>{art && <Image unoptimized width={1600} height={800} className="whole-story-art" src={art} alt="Иллюстрация этапа истории"/>}<div className="whole-story-body"><h2>Основная история</h2><p>{row.total} стр. · Внутренняя читалка</p><div className="whole-story-progress"><strong>{row.completed} из {row.total} стр. · {percent}%</strong><progress aria-label="Прогресс чтения" max={row.total} value={row.completed}/></div><Link className="whole-story-read" href={`/read/${comicId}`}>{row.page_id ? 'Продолжить чтение' : 'Начать чтение'}</Link>{source&&<p><a href={source} target="_blank" rel="noopener noreferrer">Открыть внешний источник</a></p>}<p>Позиция сохраняется отдельно от прочитанных страниц. Для синхронизации добавьте историю в библиотеку.</p></div></section>;
}
