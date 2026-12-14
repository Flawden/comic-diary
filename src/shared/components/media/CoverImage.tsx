"use client";

import {
  useState,
} from "react";

type CoverImageProps = {
  src?: string | null;
  mobileSrc?: string | null;
  alt: string;
  className?: string;
  imageClassName?: string;
  fallback?: string;
  decorative?: boolean;
};

type CoverSourceProps = {
  src: string;
  mobileSrc?: string | null;
  alt: string;
  imageClassName: string;
  fallback: string;
  decorative: boolean;
};

function CoverFallback({
  label,
}: {
  label: string;
}) {
  return (
    <div
      className="cover-fallback flex h-full w-full items-center justify-center p-3 text-center text-xs font-medium"
    >
      <span><span className="cover-fallback-symbol" aria-hidden="true">▤</span>{label}</span>
    </div>
  );
}

function CoverSource({
  src,
  mobileSrc,
  alt,
  imageClassName,
  fallback,
  decorative,
}: CoverSourceProps) {
  const [failed, setFailed] =
    useState(false);

  const [loaded, setLoaded] =
    useState(false);

  if (failed) {
    if (decorative) return null;
    return (
      <CoverFallback
        label={fallback}
      />
    );
  }

  return (
    <>
      {!loaded ? (
        <div
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center bg-[var(--surface-raised)] p-3 text-center text-xs"
        >{decorative ? null : "Загружаем обложку…"}</div>
      ) : null}

      <picture style={{display:"contents"}}>
      {mobileSrc&&mobileSrc!==src&&<source media="(max-width:639px)" srcSet={mobileSrc}/>}
      <img
        ref={(image) => {
          // Cached images can finish before React attaches onLoad.
          if (image?.complete && image.naturalWidth > 0) setLoaded(true);
        }}
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        onLoad={() =>
          setLoaded(true)
        }
        onError={() =>
          setFailed(true)
        }
        className={[
          "h-full w-full object-cover",
          "transition-opacity duration-200",
          loaded
            ? "opacity-100"
            : "opacity-0",
          imageClassName,
        ].join(" ")}
      />
      </picture>
    </>
  );
}

export function CoverImage({
  src,
  mobileSrc,
  alt,
  className = "",
  imageClassName = "",
  fallback = "Нет обложки",
  decorative = false,
}: CoverImageProps) {
  const normalized =
    src?.trim() || mobileSrc?.trim() || "";

  return (
    <div
      aria-hidden={decorative || undefined}
      className={[
        "relative overflow-hidden",
        "bg-[var(--surface-raised)]",
        "text-[var(--text-muted)]",
        className,
      ].join(" ")}
    >
      {normalized ? (
        <CoverSource
          key={normalized+":"+(mobileSrc??"")}
          mobileSrc={mobileSrc}
          src={normalized}
          alt={alt}
          imageClassName={
            imageClassName
          }
          fallback={fallback}
          decorative={decorative}
        />
      ) : (
        <CoverFallback
          label={fallback}
        />
      )}
    </div>
  );
}
