import {processProgressRewards} from '@/modules/achievements/service';
import { completeComicReading } from "@/modules/library/mutations/complete-comic-reading";
import { isCompletionScope } from "@/modules/library/completion-model";
import { updateChapterReading, readChapterWithPreviousPreview, markPreviousChaptersRead, undoPreviousChapterMarks, rateChaptersBatch } from "@/modules/library/mutations/update-chapter-reading";
import {
  NextRequest,
  NextResponse,
} from "next/server";

import { getCurrentUser } from "@/modules/auth/request-identity";
import { isSameOriginRequest } from "@/modules/auth/request-origin";

import {
  addComicToUserLibrary,
  changeUserComicProgress,
  removeComicFromUserLibrary,
  isReadingStatus,
  setUserComicStatus,
  setUserComicTracking,
  setChapterRatingPrompt,
  setLegacyComicProgress,
  updateUserComicDiary,
} from "@/modules/library/mutations/update-user-comic-state";

const INVALID_RATING = Symbol(
  "INVALID_RATING",
);

function parseOptionalRating(
  value: FormDataEntryValue | null,
): number | null | typeof INVALID_RATING {
  if (value === null) {
    return null;
  }

  if (typeof value !== "string") {
    return INVALID_RATING;
  }

  const normalized = value.trim();

  if (normalized === "") {
    return null;
  }

  const rating = Number(normalized);

  if (
    !Number.isInteger(rating) ||
    rating < 1 ||
    rating > 5
  ) {
    return INVALID_RATING;
  }

  return rating;
}

export async function POST(
  request: NextRequest,
) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      {
        error: "Forbidden",
      },
      {
        status: 403,
      },
    );
  }

  const currentUser =
    await getCurrentUser();

  if (!currentUser) {
    return NextResponse.json(
      {
        error: "Authentication required",
      },
      {
        status: 401,
      },
    );
  }

  const formData = await request.formData();

  const comicId = Number(
    formData.get("comicId"),
  );

  if (
    !Number.isInteger(comicId) ||
    comicId <= 0
  ) {
    return NextResponse.json(
      {
        error: "Invalid comicId",
      },
      {
        status: 400,
      },
    );
  }

  const intent = formData.get("intent");

  try {
    let slug: string;
    let addedIds: number[] | undefined;
    let missingEarlier: { id: number; displayCode: string; title: string | null }[] | undefined;

    if (intent === "complete-reading") {
      const scope = formData.get("scope"), snapshot = formData.get("snapshot");
      if (!isCompletionScope(scope) || typeof snapshot !== "string") {
        return NextResponse.json({ error: "Completion requires an explicit scope and chapter snapshot" }, { status: 400 });
      }
      const mode = formData.get("mode") ?? "COMPLETE";
      if (mode !== "COMPLETE" && mode !== "AVAILABLE") return NextResponse.json({ error: "Invalid completion mode" }, { status: 400 });
      slug = await completeComicReading(currentUser.id, comicId, scope, snapshot, mode);
    } else if (intent === "chapter-rating") {
      const value = formData.get("rating");
      if (typeof value !== "string" || (value !== "" && !/^[1-5]$/.test(value))) {
        return NextResponse.json({error: "Invalid chapter rating"}, {status:400});
      }
      slug = await updateChapterReading(currentUser.id, comicId, Number(formData.get("chapterId")), "rate", value === "" ? null : Number(value));
    } else if (intent === "bulk-read-previous") {
      const chapterId = Number(formData.get("chapterId"));
      const result = await markPreviousChaptersRead(currentUser.id, comicId, chapterId);
      slug = result.slug;
      addedIds = result.addedIds;
    } else if (intent === "bulk-undo") {
      let chapterIds: unknown;
      try { chapterIds = JSON.parse(String(formData.get("chapterIds"))); } catch { chapterIds = null; }
      if (!Array.isArray(chapterIds) || !chapterIds.every((id) => typeof id === "number"))
        return NextResponse.json({ error: "Invalid undo selection" }, { status: 400 });
      slug = await undoPreviousChapterMarks(currentUser.id, comicId, chapterIds);
    } else if (intent === "bulk-chapter-ratings") {
      let ratings: unknown;
      try { ratings = JSON.parse(String(formData.get("ratings"))); } catch { ratings = null; }
      if (!Array.isArray(ratings) || !ratings.every((row) => row && typeof row === "object" &&
        typeof row.id === "number" && typeof row.rating === "number"))
        return NextResponse.json({ error: "Invalid ratings" }, { status: 400 });
      slug = await rateChaptersBatch(currentUser.id, comicId, ratings);
    } else if (intent === "chapter-reading") {
      const action = formData.get("action");
      const chapterId = Number(formData.get("chapterId"));
      if (action !== "read" && action !== "unread" && action !== "read-through") {
        return NextResponse.json({ error: "Invalid chapter action" }, { status: 400 });
      }
      if (action === "read" && formData.get("previewPrevious") === "true") {
        const result = await readChapterWithPreviousPreview(currentUser.id, comicId, chapterId);
        slug = result.slug;
        missingEarlier = result.missingEarlier;
      } else {
        slug = await updateChapterReading(currentUser.id, comicId, chapterId, action);
      }
    } else if (intent === "set-legacy-progress") {
      const count = formData.get("count");
      if (typeof count !== "string" || !/^\d+$/.test(count)) {
        return NextResponse.json({ error: "Invalid progress" }, { status: 400 });
      }
      slug = await setLegacyComicProgress(currentUser.id, comicId, Number(count));
    } else if (intent === "add-to-library") {
      slug =
        await addComicToUserLibrary(
          currentUser.id,
          comicId,
        );
    } else if (
      intent === "remove-from-library"
    ) {
      slug =
        await removeComicFromUserLibrary(
          currentUser.id,
          comicId,
        );
    } else if (intent === "rating-prompt") {
      const enabled = formData.get("enabled");
      if (enabled !== "true" && enabled !== "false") return NextResponse.json({error:"Invalid preference"}, {status:400});
      slug = await setChapterRatingPrompt(currentUser.id, comicId, enabled === "true");
    } else if (intent === "set-tracking") {
      const enabled = formData.get("enabled");
      if (enabled !== "true" && enabled !== "false") return NextResponse.json({ error: "Invalid tracking preference" }, { status: 400 });
      slug = await setUserComicTracking(currentUser.id, comicId, enabled === "true");
    } else if (intent === "set-status") {
      const status =
        formData.get("status");

      if (
        typeof status !== "string" ||
        !isReadingStatus(status)
      ) {
        return NextResponse.json(
          {
            error:
              "Invalid reading status",
          },
          {
            status: 400,
          },
        );
      }

      slug =
        await setUserComicStatus(
          currentUser.id,
          comicId,
          status,
        );
    } else if (
      intent === "change-progress"
    ) {
      const delta = Number(
        formData.get("delta"),
      );

      if (
        delta !== -1 &&
        delta !== 1
      ) {
        return NextResponse.json(
          {
            error:
              "Invalid progress delta",
          },
          {
            status: 400,
          },
        );
      }

      slug =
        await changeUserComicProgress(
          currentUser.id,
          comicId,
          delta,
        );
    } else if (
      intent === "update-diary"
    ) {
      const ratingPlot =
        parseOptionalRating(
          formData.get("ratingPlot"),
        );

      const ratingCharacters =
        parseOptionalRating(
          formData.get(
            "ratingCharacters",
          ),
        );

      const ratingArt =
        parseOptionalRating(
          formData.get("ratingArt"),
        );

      const ratingDepth =
        parseOptionalRating(
          formData.get("ratingDepth"),
        );

      const ratingWorld =
        parseOptionalRating(
          formData.get("ratingWorld"),
        );

      if (
        ratingPlot === INVALID_RATING ||
        ratingCharacters === INVALID_RATING ||
        ratingArt === INVALID_RATING ||
        ratingDepth === INVALID_RATING ||
        ratingWorld === INVALID_RATING
      ) {
        return NextResponse.json(
          {
            error: "Invalid diary rating",
          },
          {
            status: 400,
          },
        );
      }

      const personalNoteValue =
        formData.get("personalNote");

      if (
        typeof personalNoteValue !==
        "string"
      ) {
        return NextResponse.json(
          {
            error:
              "Invalid personal note",
          },
          {
            status: 400,
          },
        );
      }

      const normalizedNote =
        personalNoteValue.trim();

      slug =
        await updateUserComicDiary(
          currentUser.id,
          comicId,
          {
            ratingPlot,
            ratingCharacters,
            ratingArt,
            ratingDepth,
            ratingWorld,
            personalNote:
              normalizedNote === ""
                ? null
                : normalizedNote,
          },
        );
    } else {
      return NextResponse.json(
        {
          error: "Invalid intent",
        },
        {
          status: 400,
        },
      );
    }

    await processProgressRewards(currentUser.id);
    if ((intent === "bulk-read-previous" || intent === "bulk-undo" || intent === "bulk-chapter-ratings" || intent === "chapter-rating" || intent === "chapter-reading" || intent === "set-status" || intent === "complete-reading" || intent === "rating-prompt" || intent === "add-to-library" || intent === "remove-from-library" || intent === "update-diary" || intent === "set-tracking") && request.headers.get("accept")?.includes("application/json")) {
      return NextResponse.json({ ok: true, ...(addedIds ? { addedIds } : {}), ...(missingEarlier ? { missingEarlier } : {}) }, { headers: { "Cache-Control": "private, no-store" } });
    }

    return new Response(
      null,
      {
        status: 303,
        headers: {
          Location:
            `/comics/${encodeURIComponent(slug)}${["update-diary","set-legacy-progress"].includes(String(intent)) ? "#my-reading" : ""}`,
        },
      },
    );
  } catch (error) {
    console.error(error);

    return NextResponse.json(
      {
        error:
          "Unable to update reading state",
      },
      {
        status: 400,
      },
    );
  }
}
