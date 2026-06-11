"use client";

import type React from "react";

/**
 * Mouse-tracking spotlight for cards. Attach as onMouseMove and pair with
 * the `lc-spotlight` class — theme.css paints a radial highlight at the
 * cursor position via the --lc-mx/--lc-my vars set here.
 */
export function trackSpotlight(e: React.MouseEvent<HTMLElement>): void {
  const el = e.currentTarget;
  const r = el.getBoundingClientRect();
  el.style.setProperty("--lc-mx", `${e.clientX - r.left}px`);
  el.style.setProperty("--lc-my", `${e.clientY - r.top}px`);
}
