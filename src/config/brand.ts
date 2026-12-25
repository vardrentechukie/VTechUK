/**
 * The one Vardren brand. Every application, manifest, email, notification and generated report reads its identity from here.
 * There is no per-organisation branding: organisations appear by legal name inside business documents, selectors and listings,
 * but never change the application name, logo, colours, fonts or wording.
 *
 * Colour values are copied from src/styles/tokens.css, which remains the source of truth for styling.
 * Keep this file in step with that one; tests/brand.test.mjs fails if they drift.
 */
export const brand = {
  name: "Vardren",
  company: "Vardren Technologies",
  /** Primary tagline. */
  tagline: "Built from frontline experience.",
  /** Product positioning. */
  positioning: "The complete workforce and operations platform for security companies.",
  /** Short descriptor used beside the wordmark and in metadata. */
  descriptor: "Workforce and operations management for security companies.",
  promise: "Less administration. Better-connected teams. More time for security.",
  /** Development began in 2026. This is not an incorporation date. */
  developmentStarted: 2026,
  assistant: "Theo",
  domain: "vardren.co.uk",
  locale: "en-GB",
  /** Static artwork shipped with the application. Never redrawn, never replaced per organisation. */
  assets: {
    wordmark: "/brand/vardren-wordmark.png",
    wordmarkReverse: "/brand/vardren-wordmark-reverse.png",
    emailLogo: "/brand/vardren-email-logo.png",
    icon192: "/icons/icon-192.png",
    icon512: "/icons/icon-512.png",
    iconMaskable: "/icons/icon-maskable-512.png",
    appleTouchIcon: "/icons/apple-touch-icon.png",
  },
  /** Kyle's palette (December 2026). Yellow is a background colour that always carries black text; light grey is never text. */
  colours: {
    yellow: "#FAF101",
    black: "#000000",
    white: "#FFFFFF",
    grey: "#E4E4E4",
    pastel: { lavender: "#B8BCEA", peach: "#FBDFB7", mint: "#CEF0E4", ice: "#C2EDF1", lilac: "#EBDCF3" },
    /** One colour per module. */
    modules: { dashboard: "#FAF101", workforce: "#B8BCEA", incidents: "#FBDFB7", hr: "#CEF0E4", scheduling: "#C2EDF1", theo: "#EBDCF3", command: "#000000" },
    status: { success: "#16A34A", warning: "#D97706", critical: "#DC2626" },
  },
  /** Browser, installed-app and email chrome. */
  chrome: { themeColour: "#121317", themeColourDark: "#000000", manifestThemeColour: "#000000", backgroundColour: "#FFFFFF" },
  pwa: { startUrl: "/officer/", scope: "/officer/", display: "standalone" },
} as const;

export type Brand = typeof brand;
/** Headline used for the browser title and the OpenGraph card. */
export const brandTitle = `${brand.name} · ${brand.descriptor}`;
