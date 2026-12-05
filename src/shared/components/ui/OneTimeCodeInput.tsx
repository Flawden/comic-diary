"use client";

import { type InputHTMLAttributes, useId } from "react";

/** One native text field: preserves case and all 256 bits of the existing token. */
export function OneTimeCodeInput(props: Pick<InputHTMLAttributes<HTMLInputElement>, "className" | "disabled"> & { "aria-label": string }) {
  const hint = useId();
  return <>
    <input {...props} type="text" name="token" required minLength={43} maxLength={43}
      pattern={"[A-Za-z0-9_\\-]{43}"} autoComplete="one-time-code" inputMode="text"
      autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-describedby={hint}
      title="Скопируйте полный код из письма: 43 символа, с сохранением регистра."
      onPaste={event => {
        // A mail client may surround a copied token with spaces/newlines.
        // Normalize only a complete valid token, never URLs or partial values.
        const token = event.clipboardData.getData("text").trim();
        if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return;
        event.preventDefault();
        const input = event.currentTarget;
        input.value = token;
        input.setSelectionRange(token.length, token.length);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }} />
    <span id={hint} className="mt-2 block text-xs font-normal leading-5 text-[var(--muted)]">
      Скопируйте код целиком из письма и вставьте сюда. Регистр букв важен.
    </span>
  </>;
}
