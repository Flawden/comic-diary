import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { DESIGN_COOKIE, nextDesignEnabled, resolveDesign, resolveDesignTheme } from "./design";

export const getDesignAppearance = cache(async () => {
  const jar = await cookies();
  const nextEnabled = nextDesignEnabled(process.env);
  const design = resolveDesign(jar.get(DESIGN_COOKIE)?.value, nextEnabled);
  return { design, nextEnabled, theme: resolveDesignTheme(design, name => jar.get(name)?.value) };
});
