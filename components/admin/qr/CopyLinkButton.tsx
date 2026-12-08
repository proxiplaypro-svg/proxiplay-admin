"use client";

import { useState } from "react";

/** Copie dans le presse-papiers, avec repli pour les navigateurs sans API Clipboard. */
export async function copyText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Permission refusée ou contexte non sécurisé : repli ci-dessous.
  }
  try {
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    return copied;
  } catch {
    return false;
  }
}

export function CopyLinkButton({ value, label = "Copier le lien" }: { value: string; label?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <button
      type="button"
      data-testid="copy-link"
      data-copy-value={value}
      aria-label={`${label} : ${value}`}
      onClick={() => {
        void copyText(value).then((copied) => {
          setState(copied ? "copied" : "failed");
          window.setTimeout(() => setState("idle"), 2000);
        });
      }}
      className="whitespace-nowrap rounded-[8px] border border-[#E8E8E4] bg-white px-3 py-1.5 text-[12px] text-[#444]"
    >
      {state === "copied" ? "Copié ✓" : state === "failed" ? "Copie impossible" : label}
    </button>
  );
}
