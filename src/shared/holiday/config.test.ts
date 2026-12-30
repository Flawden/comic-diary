import { test } from "node:test";
import assert from "node:assert/strict";
import { holidayOptions, isHolidayPage } from "./config";

test("holiday flags are independent, runtime-only and fail closed", () => {
  assert.deepEqual(holidayOptions({}), { snow: false, garland: false });
  for (const value of ["false", "1", "TRUE", " true", "yes", ""]) {
    assert.deepEqual(holidayOptions({HOLIDAY_SNOW_ENABLED: value, HOLIDAY_GARLAND_ENABLED: value}), {snow: false, garland: false});
  }
  assert.deepEqual(holidayOptions({HOLIDAY_SNOW_ENABLED: "true"}), {snow: true, garland: false});
  assert.deepEqual(holidayOptions({HOLIDAY_GARLAND_ENABLED: "true"}), {snow: false, garland: true});
});

test("seasonal effects never enter administration or reader route trees", () => {
  for (const path of ["/", "/library", "/updates", "/comics/book"]) assert.equal(isHolidayPage(path), true);
  for (const path of ["/admin", "/admin/comics", "/read", "/read/book", "/reader/book", "/comics/book/chapters/2", "/comics/book/read"]) assert.equal(isHolidayPage(path), false);
});
