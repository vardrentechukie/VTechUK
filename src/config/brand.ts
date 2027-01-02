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
  positioning: "The complete UK security and facilities management operations platform.",
  /** The two bundles Vardren is sold as. Facilities management is a module switched on per organisation. */
  bundles: { security: "Vardren Security: rota, vetting, patrols, incidents and pay for security teams.", securityFm: "Vardren Security + FM: everything in Security, plus statutory maintenance, work orders, permits to work and building compliance, on one site record." },
  /** Short descriptor used beside the wordmark and in metadata. */
  descriptor: "Security and facilities management operations platform for UK companies.",
  /** For search results and share cards. Title up to 60 characters, description 120 to 160. */
  seoTitle: "Vardren | UK Security & Facilities Management Software",
  seoDescription: "Run shifts, BS 7858 vetting, SIA ACS, Martyn's Law, statutory PPM, permits to work and incidents in one UK platform. Book a demo with Vardren.",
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
    // Drawn from the vector mark (public/icons/icon.svg). The ?v= makes phones fetch new icons rather than keep old ones.
    icon192: "/icons/icon-192.png?v=2",
    icon512: "/icons/icon-512.png?v=2",
    iconMaskable: "/icons/icon-maskable-512.png?v=2",
    iconMaskable192: "/icons/icon-maskable-192.png?v=2",
    appleTouchIcon: "/icons/apple-touch-icon.png?v=2",
    iconSvg: "/icons/icon.svg?v=2",
    /** White on transparent: Android shows notification badges as a silhouette. */
    badge: "/icons/badge-96.png?v=2",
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
  chrome: { themeColour: "#f5ea00", themeColourDark: "#000000", manifestThemeColour: "#f5ea00", backgroundColour: "#FFFFFF" },
  pwa: { startUrl: "/officer/", scope: "/officer/", display: "standalone" },
} as const;

export type Brand = typeof brand;
/** Headline used for the browser title and the OpenGraph card. */
export const brandTitle = `${brand.name} · ${brand.descriptor}`;
