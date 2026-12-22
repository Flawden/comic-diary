import type { SVGProps } from "react";

const paths = {
  home: "m3 10 9-7 9 7v10h-6v-6H9v6H3Z",
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  book: "M12 5C8 2 4 3 2 4v15c3-1 6-1 10 1 4-2 7-2 10-1V4c-2-1-6-2-10 1Zm0 0v15",
  leaf: "M20 3C8 1 2 8 5 15s15 5 15-12ZM4 21 16 9 M8 17v-6 M12 13h6",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  clock: "M12 8v5l3 2 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
  star: "m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z",
  bookmark: "M6 3h12v18l-6-4-6 4Z",
  play: "m9 5 11 7-11 7Z",
  tea: "M4 10h13v6a6.5 6.5 0 0 1-13 0Zm13 1h2a3 3 0 0 1 0 6h-2 M3 23h16 M8 7c-4-3 3-4 0-6 M13 7c-3-2 3-3 0-6",
} as const;

export function DesignIcon({ name, ...props }: SVGProps<SVGSVGElement> & { name: keyof typeof paths }) {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" {...props}><path d={paths[name]} /></svg>;
}

export function DragonMark() {
  return <svg aria-hidden="true" viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M50 13 42 8l1 10-11-3 5 7-12 3-7 10 9-2 5 6 12-1 9-8-3-7 6-3-9-1 3-6Z" fill="currentColor" strokeWidth="1"/><path d="m42 25 3 1 M31 37C7 32 4 57 30 57c-21-4-13-16-6-12 6 4 17 7 25-3 M27 28C9 16 9 6 18 3 M22 31C5 25 1 16 4 9 M48 35c8 3 14 1 15-2 M49 39c8 3 11 4 12 7 M34 22 30 8l8 9"/></svg>;
}
