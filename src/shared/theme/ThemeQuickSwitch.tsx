"use client";
import { useState } from "react";
import { persistTheme, useTheme } from "./client";
import type { ThemeId } from "./themes";
export function ThemeQuickSwitch({ initialTheme }: { initialTheme: ThemeId }) {
  const theme=useTheme(initialTheme);
  const [error,setError]=useState("");
  return <label className="theme-quick-switch"><span className="sr-only">Тема сайта</span><select aria-label="Тема сайта" value={theme} onChange={event=>{try{setError(persistTheme(event.target.value as ThemeId)?"":"Не удалось сохранить тему");}catch{setError("Не удалось сохранить тему");}}}><option value="tea">Чайная</option><option value="paper">Бумажная</option><option value="night">Ночная</option></select>{error&&<span role="alert">{error}</span>}</label>;
}
