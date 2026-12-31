export type HolidayOptions = { snow: boolean; garland: boolean };

/** Runtime flags: never bake seasonal activation into the image. */
export function holidayOptions(env: Record<string, string | undefined>): HolidayOptions {
  return {
    snow: env.HOLIDAY_SNOW_ENABLED === "true",
    garland: env.HOLIDAY_GARLAND_ENABLED === "true",
  };
}

export function isHolidayPage(pathname: string): boolean {
  return !/\/(admin|read|reader|chapters)(\/|$)/.test(pathname);
}
