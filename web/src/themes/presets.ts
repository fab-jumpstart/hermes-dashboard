import type { DashboardTheme, ThemeTypography, ThemeLayout } from "./types";

/**
 * Built-in dashboard themes.
 *
 * Each theme defines its own palette, typography, and layout so switching
 * themes produces visible changes beyond just color — fonts, density, and
 * corner-radius all shift to match the theme's personality.
 *
 * Theme names must stay in sync with the backend's
 * `_BUILTIN_DASHBOARD_THEMES` list in `hermes_cli/web_server.py`.
 */

// ---------------------------------------------------------------------------
// Shared typography / layout presets
// ---------------------------------------------------------------------------

/** Default system stack - neutral, safe fallback for every platform. */
const SYSTEM_SANS =
  'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const SYSTEM_MONO =
  'ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace';
const RALEWAY_FONT_URL =
  "https://fonts.googleapis.com/css2?family=Raleway:wght@400;500;600;700;800&display=swap";
const RALEWAY_SANS = `"Raleway", ${SYSTEM_SANS}`;

const DEFAULT_TYPOGRAPHY: ThemeTypography = {
  fontSans: RALEWAY_SANS,
  fontMono: SYSTEM_MONO,
  fontUrl: RALEWAY_FONT_URL,
  baseSize: "17.2px",
  lineHeight: "1.5",
  letterSpacing: "0",
};

const DEFAULT_LAYOUT: ThemeLayout = {
  radius: "0.5rem",
  density: "spacious",
};

// ---------------------------------------------------------------------------
// Themes
// ---------------------------------------------------------------------------

export const defaultTheme: DashboardTheme = {
  name: "default",
  label: "Jumpstart Navy",
  description: "Jumpstart dashboard with navy navigation and light surfaces",
  palette: {
    background: { hex: "#f7f7f7", alpha: 1 },
    midground: { hex: "#0a122a", alpha: 1 },
    foreground: { hex: "#ffffff", alpha: 0 },
    warmGlow: "rgba(33, 204, 54, 0.12)",
    noiseOpacity: 0,
  },
  typography: DEFAULT_TYPOGRAPHY,
  layout: DEFAULT_LAYOUT,
  componentStyles: {
    sidebar: {
      background: "var(--ds-color-navy)",
      foreground: "var(--ds-text-on-dark)",
    },
  },
  colorOverrides: {
    card: "#ffffff",
    cardForeground: "#0a122a",
    popover: "#ffffff",
    popoverForeground: "#0a122a",
    primary: "#21cc36",
    primaryForeground: "#ffffff",
    secondary: "#f3f4f6",
    secondaryForeground: "#0a122a",
    muted: "#f0f0f0",
    mutedForeground: "#636466",
    accent: "#ccf1d2",
    accentForeground: "#0a122a",
    destructive: "#e81167",
    destructiveForeground: "#ffffff",
    success: "#21cc36",
    warning: "#f0c808",
    border: "#e5e7eb",
    input: "#d1d5db",
    ring: "#21cc36",
  },
};

export const BUILTIN_THEMES: Record<string, DashboardTheme> = {
  default: defaultTheme,
};
