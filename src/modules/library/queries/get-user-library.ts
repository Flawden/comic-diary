import {comicMobileArt} from "@/db/schema";
import {enabled as readerEnabled} from "@/modules/reader/config";
import { pagePercent } from "@/modules/whole-comic/policy";
import { comicReadingSettings, wholeComicProgress } from "@/db/schema";
import { getChapterReading } from "./get-chapter-reading";
import {
  and,
  asc,
  desc,
  eq,
  or,
} from "drizzle-orm";

import { db } from "@/db";

import {
  categories,
  comics,
  userComics,
  users,
} from "@/db/schema";

export async function getUserLibrary(
  userId: number,
) {
  const rows = await db
    .select({
      readingMode: comicReadingSettings.mode, wholeTotal: comicReadingSettings.totalPages, wholePages: wholeComicProgress.pages,
      legacyChapterCounter:userComics.readerLegacyChapterCounter,
      trackingEnabled: userComics.trackingEnabled,
      comicId: comics.id,
      slug: comics.slug,
      title: comics.title,
      coverUrl: comics.coverUrl,
      coverMobileUrl: comicMobileArt.coverMobile,
      sourceUrl: comics.sourceUrl,
      seriesStatus: comics.seriesStatus,
      workType: comics.workType,
      workFormat: comics.workFormat,
      totalChapters: comics.totalChapters,
      categoryName: categories.name,
      visibility: comics.visibility,
      publicationStatus: comics.publicationStatus,
      ownerUserId: comics.ownerUserId,
      status: userComics.status,
      currentChapter: userComics.currentChapter,
      ratingPlot: userComics.ratingPlot,
      ratingCharacters: userComics.ratingCharacters,
      ratingArt: userComics.ratingArt,
      ratingDepth: userComics.ratingDepth,
      ratingWorld: userComics.ratingWorld,
      personalNote: userComics.personalNote,
      updatedAt: userComics.updatedAt,
    })
    .from(userComics)
    .innerJoin(
      users,
      eq(
        userComics.userId,
        users.id,
      ),
    )
    .innerJoin(
      comics,
      eq(
        userComics.comicId,
        comics.id,
      ),
    )
    .leftJoin(
      categories,
      eq(
        comics.categoryId,
        categories.id,
      ),
    )
    .leftJoin(comicMobileArt,eq(comicMobileArt.comicId,comics.id))
    .leftJoin(comicReadingSettings, eq(comicReadingSettings.comicId, comics.id))
    .leftJoin(wholeComicProgress, and(eq(wholeComicProgress.comicId, comics.id), eq(wholeComicProgress.userId, userId)))
    .where(
      and(
        eq(
          userComics.userId,
          userId,
        ),
        eq(userComics.inLibrary, true),
        or(
          eq(
            comics.visibility,
            "SHARED",
          ),
          and(
            eq(
              comics.visibility,
              "PRIVATE",
            ),
            eq(
              comics.ownerUserId,
              userId,
            ),
          ),
        ),
      ),
    )
    .orderBy(
      desc(userComics.updatedAt),
      asc(comics.title),
    );

  return Promise.all(
    rows.map(
      async (item) => {
        const chapterReading = await getChapterReading(userId, item.comicId);
        const progressCeiling = chapterReading.registered ? chapterReading.progressCeiling : null;
        const currentChapter = progressCeiling === null ? item.currentChapter : Math.min(item.currentChapter, progressCeiling);

        return {
          ...item,
          internalReading:readerEnabled()
            ? await (await import("@/modules/reader/subjects")).readerTargets(item.comicId,userId)
            : {whole:null,chapters:{},resume:null},
          wholeProgress: item.readingMode === "WHOLE" && item.wholeTotal ? {pages:item.wholePages??0,totalPages:item.wholeTotal,percent:pagePercent(item.wholePages??0,item.wholeTotal)} : null,
          currentChapter: chapterReading.registered ? chapterReading.currentChapter : currentChapter,
          progressCeiling,
          chapterReading,
        };
      },
    ),
  );
}

export type UserLibraryItem =
  Awaited<
    ReturnType<typeof getUserLibrary>
  >[number];
