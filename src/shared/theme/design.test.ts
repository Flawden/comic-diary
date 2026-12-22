import { test } from "node:test";
import assert from "node:assert/strict";
import { DESIGN_COOKIE, NEXT_THEME_COOKIE, nextDesignEnabled, resolveDesign, resolveDesignTheme } from "./design";
import { THEME_COOKIE } from "./themes";

test("Classic is the default and server disabling overrides a saved Next choice", () => {
  for (const saved of [undefined, "", "classic", "NEXT", "unknown", "next"]) {
    assert.equal(resolveDesign(saved, false), "classic");
  }
  assert.equal(resolveDesign("next", true), "next");
  assert.equal(resolveDesign(undefined, true), "classic");
  for (const flag of [undefined, "1", "TRUE", "false"]) {
    assert.equal(nextDesignEnabled({ DRACOTEKA_NEXT_DESIGN_ENABLED: flag }), false);
  }
  assert.equal(nextDesignEnabled({ DRACOTEKA_NEXT_DESIGN_ENABLED: "true" }), true);
  assert.equal(nextDesignEnabled({ COMIC_DIARY_DEPLOYMENT_ENV: "staging" }), true);
  assert.equal(nextDesignEnabled({ COMIC_DIARY_DEPLOYMENT_ENV: "staging", DRACOTEKA_NEXT_DESIGN_ENABLED: "false" }), false);
  assert.equal(nextDesignEnabled({ COMIC_DIARY_DEPLOYMENT_ENV: "production" }), false);
});

test("design choice and the two theme preferences are independent", () => {
  const cookies: Record<string, string> = { [DESIGN_COOKIE]: "next", [THEME_COOKIE]: "paper", [NEXT_THEME_COOKIE]: "night" };
  const read = (name: string) => cookies[name];
  assert.equal(resolveDesignTheme("classic", read), "paper");
  assert.equal(resolveDesignTheme("next", read), "night");
  assert.equal(resolveDesignTheme(resolveDesign(cookies[DESIGN_COOKIE], false), read), "paper");
  delete cookies[NEXT_THEME_COOKIE];
  assert.equal(resolveDesignTheme("next", read), "paper", "existing browser theme remains a fallback");
});
