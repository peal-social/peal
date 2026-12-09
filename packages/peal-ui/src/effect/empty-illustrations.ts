import type { Html } from "effect/ui/html";
import { cx } from "./cx";

interface EmptyIllustrationOptions {
  readonly className?: string;
}

const SURFACE_FILL = "var(--surface-1)";
const WIRE_MUTED = "color-mix(in oklab, var(--ink-tertiary) 68%, transparent)";
const WIRE_FAINT = "color-mix(in oklab, var(--ink-tertiary) 32%, transparent)";
const WIRE_BRIGHT = "var(--foreground)";
const ACCENT_BRAND = "var(--brand)";

// ---------------------------------------------------------------------------
// 1. Inbox — double-walled open tray + floating message card
// ---------------------------------------------------------------------------

const INBOX_TRAY_SILHOUETTE =
  "M18.00 62.50 Q18.00 57.00 22.92 54.54 L51.08 40.46 Q56.00 38.00 60.92 40.46 L89.08 54.54 Q94.00 57.00 94.00 62.50 L94.00 65.50 Q94.00 71.00 89.08 73.46 L60.92 87.54 Q56.00 90.00 51.08 87.54 L22.92 73.46 Q18.00 71.00 18.00 65.50 Z";
const INBOX_TRAY_OUTER_TOP =
  "M51.08 40.46 Q56.00 38.00 60.92 40.46 L89.63 54.81 Q94.00 57.00 89.63 59.19 L87.00 60.50 Q84.50 61.75 83.47 64.36 L82.56 66.68 Q81.46 69.47 78.78 70.81 L70.84 74.78 Q68.54 75.93 67.14 73.78 L66.90 73.40 Q65.50 71.25 63.20 72.40 L60.37 73.81 Q56.00 76.00 51.63 73.81 L22.92 59.46 Q18.00 57.00 22.92 54.54 Z";
const INBOX_TRAY_INNER_RIM =
  "M52.78 45.01 Q56.00 43.40 59.22 45.01 L80.32 55.56 Q83.20 57.00 80.32 58.44 L79.09 59.05 Q76.94 60.13 76.11 62.38 L75.40 64.31 Q74.50 66.75 72.17 67.91 L66.70 70.65 Q64.70 71.65 63.58 69.73 L63.38 69.39 Q62.26 67.47 60.26 68.47 L58.88 69.16 Q56.00 70.60 53.12 69.16 L32.02 58.61 Q28.80 57.00 32.02 55.39 Z";
const INBOX_TRAY_INNER_FLOOR = "M38.80 62.00 L53.14 54.83 Q56.00 53.40 58.86 54.83 L73.20 62.00";
const INBOX_TRAY_BACK_CORNER = "M56.00 43.40 L56.00 53.40";
const INBOX_TRAY_FRONT_EDGE = "M56.00 76.20 L56.00 89.20";
const INBOX_ENVELOPE_OUTER =
  "M24.76 38.38 Q21.00 36.50 24.76 34.62 L60.24 16.88 Q64.00 15.00 67.76 16.88 L87.24 26.62 Q91.00 28.50 87.24 30.38 L51.76 48.12 Q48.00 50.00 44.24 48.12 Z";
const INBOX_ENVELOPE_FLAP = "M22.60 35.70 L53.01 34.05 Q58.50 33.75 60.07 28.48 L63.60 16.60";

// ---------------------------------------------------------------------------
// 2. Channels — isometric channel lattice + levitating hexagon node
// ---------------------------------------------------------------------------

const CHANNELS_GROUNDED_TILES = [
  {
    id: "top-left",
    silhouette:
      "M13.00 50.08 Q13.00 48.00 14.85 47.04 L25.16 41.68 Q28.00 40.20 30.84 41.68 L41.15 47.04 Q43.00 48.00 43.00 50.08 L43.00 50.52 Q43.00 52.60 41.15 53.56 L30.84 58.92 Q28.00 60.40 25.16 58.92 L14.85 53.56 Q13.00 52.60 13.00 50.52 Z",
    top: "M25.16 41.68 Q28.00 40.20 30.84 41.68 L40.16 46.52 Q43.00 48.00 40.16 49.48 L30.84 54.32 Q28.00 55.80 25.16 54.32 L15.84 49.48 Q13.00 48.00 15.84 46.52 Z",
  },
  {
    id: "hub",
    silhouette:
      "M38.40 62.08 Q38.40 60.00 39.70 58.37 L42.93 54.30 Q44.93 51.80 48.13 51.80 L55.87 51.80 Q59.07 51.80 61.07 54.30 L64.30 58.37 Q65.60 60.00 65.60 62.08 L65.60 62.52 Q65.60 64.60 64.30 66.23 L61.07 70.30 Q59.07 72.80 55.87 72.80 L48.13 72.80 Q44.93 72.80 42.93 70.30 L39.70 66.23 Q38.40 64.60 38.40 62.52 Z",
    top: "M63.61 57.50 Q65.60 60.00 63.61 62.50 L61.07 65.70 Q59.07 68.20 55.87 68.20 L48.13 68.20 Q44.93 68.20 42.93 65.70 L40.39 62.50 Q38.40 60.00 40.39 57.50 L42.93 54.30 Q44.93 51.80 48.13 51.80 L55.87 51.80 Q59.07 51.80 61.07 54.30 Z",
  },
  {
    id: "bottom-left",
    silhouette:
      "M14.40 74.08 Q14.40 72.00 15.70 70.37 L18.93 66.30 Q20.93 63.80 24.13 63.80 L31.87 63.80 Q35.07 63.80 37.07 66.30 L40.30 70.37 Q41.60 72.00 41.60 74.08 L41.60 74.52 Q41.60 76.60 40.30 78.23 L37.07 82.30 Q35.07 84.80 31.87 84.80 L24.13 84.80 Q20.93 84.80 18.93 82.30 L15.70 78.23 Q14.40 76.60 14.40 74.52 Z",
    top: "M39.61 69.50 Q41.60 72.00 39.61 74.50 L37.07 77.70 Q35.07 80.20 31.87 80.20 L24.13 80.20 Q20.93 80.20 18.93 77.70 L16.39 74.50 Q14.40 72.00 16.39 69.50 L18.93 66.30 Q20.93 63.80 24.13 63.80 L31.87 63.80 Q35.07 63.80 37.07 66.30 Z",
  },
  {
    id: "bottom-right",
    silhouette:
      "M61.00 74.08 Q61.00 72.00 62.85 71.04 L73.16 65.68 Q76.00 64.20 78.84 65.68 L89.15 71.04 Q91.00 72.00 91.00 74.08 L91.00 74.52 Q91.00 76.60 89.15 77.56 L78.84 82.92 Q76.00 84.40 73.16 82.92 L62.85 77.56 Q61.00 76.60 61.00 74.52 Z",
    top: "M73.16 65.68 Q76.00 64.20 78.84 65.68 L88.16 70.52 Q91.00 72.00 88.16 73.48 L78.84 78.32 Q76.00 79.80 73.16 78.32 L63.84 73.48 Q61.00 72.00 63.84 70.52 Z",
  },
  {
    id: "bottom",
    silhouette:
      "M37.00 86.08 Q37.00 84.00 38.85 83.04 L49.16 77.68 Q52.00 76.20 54.84 77.68 L65.15 83.04 Q67.00 84.00 67.00 86.08 L67.00 86.52 Q67.00 88.60 65.15 89.56 L54.84 94.92 Q52.00 96.40 49.16 94.92 L38.85 89.56 Q37.00 88.60 37.00 86.52 Z",
    top: "M49.16 77.68 Q52.00 76.20 54.84 77.68 L64.16 82.52 Q67.00 84.00 64.16 85.48 L54.84 90.32 Q52.00 91.80 49.16 90.32 L39.84 85.48 Q37.00 84.00 39.84 82.52 Z",
  },
] as const;

const CHANNELS_SOLID_TRACKS = [
  "M28.00 48.00 L45.29 39.35 Q52.00 36.00 58.71 39.35 L76.00 48.00",
  "M28.00 48.00 L14.81 54.59 Q9.00 57.50 14.17 61.44 L28.00 72.00",
  "M28 48 L76 72",
  "M28 72 L76 48",
  "M28.00 72.00 L48.42 82.21 Q52.00 84.00 55.58 82.21 L76.00 72.00",
] as const;

const CHANNELS_DASHED_TRACK = "M76.00 72.00 L91.19 64.41 Q97.00 61.50 91.53 57.99 L76.00 48.00";
const CHANNELS_DASHED_SLOT =
  "M87.61 45.50 Q89.60 48.00 87.61 50.50 L85.07 53.70 Q83.07 56.20 79.87 56.20 L72.13 56.20 Q68.93 56.20 66.93 53.70 L64.39 50.50 Q62.40 48.00 64.39 45.50 L66.93 42.30 Q68.93 39.80 72.13 39.80 L79.87 39.80 Q83.07 39.80 85.07 42.30 Z";
const CHANNELS_FLOATING_SILHOUETTE =
  "M64.00 23.08 Q64.00 21.00 65.29 19.37 L68.74 15.01 Q70.72 12.50 73.92 12.50 L82.08 12.50 Q85.28 12.50 87.26 15.01 L90.71 19.37 Q92.00 21.00 92.00 23.08 L92.00 23.72 Q92.00 25.80 90.71 27.43 L87.26 31.79 Q85.28 34.30 82.08 34.30 L73.92 34.30 Q70.72 34.30 68.74 31.79 L65.29 27.43 Q64.00 25.80 64.00 23.72 Z";
const CHANNELS_FLOATING_TOP =
  "M90.02 18.49 Q92.00 21.00 90.02 23.51 L87.26 26.99 Q85.28 29.50 82.08 29.50 L73.92 29.50 Q70.72 29.50 68.74 26.99 L65.98 23.51 Q64.00 21.00 65.98 18.49 L68.74 15.01 Q70.72 12.50 73.92 12.50 L82.08 12.50 Q85.28 12.50 87.26 15.01 Z";
const CHANNELS_SIGNAL_ARC = "M96.2 16.5 A9.4 9.4 0 0 1 95.8 28.2";

// ---------------------------------------------------------------------------
// 3. Posts — isometric publishing calendar + docking post card
// ---------------------------------------------------------------------------

const POSTS_BOARD_SILHOUETTE =
  "M10.00 66.53 Q10.00 64.00 12.26 62.87 L53.98 42.01 Q58.00 40.00 62.02 42.01 L99.74 60.87 Q102.00 62.00 102.00 64.53 L102.00 64.97 Q102.00 67.50 99.74 68.63 L58.02 89.49 Q54.00 91.50 49.98 89.49 L12.26 70.63 Q10.00 69.50 10.00 66.97 Z";
const POSTS_BOARD_TOP =
  "M53.98 42.01 Q58.00 40.00 62.02 42.01 L97.98 59.99 Q102.00 62.00 97.98 64.01 L58.02 83.99 Q54.00 86.00 49.98 83.99 L14.02 66.01 Q10.00 64.00 14.02 61.99 Z";
const POSTS_HEADER_LINE = "M21.50 67.25 L64.50 45.75";
const POSTS_GRID_LINES = [
  "M39.50 75.75 L81.50 54.75",
  "M35.00 60.50 L67.50 76.75",
  "M51.00 52.50 L83.50 68.75",
] as const;
const POSTS_PILL_LINES = ["M33.00 70.00 L40.00 66.50", "M65.00 71.00 L73.00 67.00"] as const;
const POSTS_DASHED_SLOT =
  "M65.85 48.07 Q68.00 47.00 70.15 48.07 L80.85 53.43 Q83.00 54.50 80.85 55.57 L68.15 61.93 Q66.00 63.00 63.85 61.93 L53.15 56.57 Q51.00 55.50 53.15 54.43 Z";
const POSTS_CARD_SILHOUETTE =
  "M34.00 32.66 Q34.00 31.00 35.48 30.26 L62.96 16.52 Q66.00 15.00 69.04 16.52 L88.52 26.26 Q90.00 27.00 90.00 28.66 L90.00 28.94 Q90.00 30.60 88.52 31.34 L61.04 45.08 Q58.00 46.60 54.96 45.08 L35.48 35.34 Q34.00 34.60 34.00 32.94 Z";
const POSTS_CARD_TOP =
  "M62.96 16.52 Q66.00 15.00 69.04 16.52 L86.96 25.48 Q90.00 27.00 86.96 28.52 L61.04 41.48 Q58.00 43.00 54.96 41.48 L37.04 32.52 Q34.00 31.00 37.04 29.48 Z";
const POSTS_CARD_LINE_1 = "M48.50 32.25 L66.50 23.25";
const POSTS_CARD_LINE_2 = "M55.50 35.75 L68.00 29.50";

// ---------------------------------------------------------------------------
// 4. Media / Studio — layered media deck + docking hero gallery frame
// ---------------------------------------------------------------------------

const MEDIA_BASE_1_SILHOUETTE =
  "M12.00 74.93 Q12.00 73.00 13.73 72.14 L52.24 52.88 Q56.00 51.00 59.76 52.88 L90.27 68.14 Q92.00 69.00 92.00 70.93 L92.00 71.27 Q92.00 73.20 90.27 74.06 L51.76 93.32 Q48.00 95.20 44.24 93.32 L13.73 78.06 Q12.00 77.20 12.00 75.27 Z";
const MEDIA_BASE_1_TOP =
  "M52.24 52.88 Q56.00 51.00 59.76 52.88 L88.24 67.12 Q92.00 69.00 88.24 70.88 L51.76 89.12 Q48.00 91.00 44.24 89.12 L15.76 74.88 Q12.00 73.00 15.76 71.12 Z";
const MEDIA_BASE_2_SILHOUETTE =
  "M16.00 61.93 Q16.00 60.00 17.73 59.14 L56.24 39.88 Q60.00 38.00 63.76 39.88 L94.27 55.14 Q96.00 56.00 96.00 57.93 L96.00 58.27 Q96.00 60.20 94.27 61.06 L55.76 80.32 Q52.00 82.20 48.24 80.32 L17.73 65.06 Q16.00 64.20 16.00 62.27 Z";
const MEDIA_BASE_2_TOP =
  "M56.24 39.88 Q60.00 38.00 63.76 39.88 L92.24 54.12 Q96.00 56.00 92.24 57.88 L55.76 76.12 Q52.00 78.00 48.24 76.12 L19.76 61.88 Q16.00 60.00 19.76 58.12 Z";
const MEDIA_BASE_2_INNER =
  "M57.76 43.62 Q60.00 42.50 62.24 43.62 L84.76 54.88 Q87.00 56.00 84.76 57.12 L54.24 72.38 Q52.00 73.50 49.76 72.38 L27.24 61.12 Q25.00 60.00 27.24 58.88 Z";
const MEDIA_FLOAT_SILHOUETTE =
  "M22.00 33.84 Q22.00 32.00 23.65 31.18 L58.42 13.79 Q62.00 12.00 65.58 13.79 L92.35 27.18 Q94.00 28.00 94.00 29.84 L94.00 30.16 Q94.00 32.00 92.35 32.82 L57.58 50.21 Q54.00 52.00 50.42 50.21 L23.65 36.82 Q22.00 36.00 22.00 34.16 Z";
const MEDIA_FLOAT_TOP =
  "M58.42 13.79 Q62.00 12.00 65.58 13.79 L90.42 26.21 Q94.00 28.00 90.42 29.79 L57.58 46.21 Q54.00 48.00 50.42 46.21 L25.58 33.79 Q22.00 32.00 25.58 30.21 Z";
const MEDIA_HORIZON =
  "M52.00 41.00 L50.61 34.73 Q50.00 32.00 52.80 32.00 L61.20 32.00 Q64.00 32.00 63.07 29.36 L61.93 26.14 Q61.00 23.50 63.78 23.81 L79.00 25.50";

// ---------------------------------------------------------------------------
// 5. Analytics — isometric chart stage + docking tall bar prism
// ---------------------------------------------------------------------------

const ANALYTICS_PLATE_SILHOUETTE =
  "M10.00 73.21 Q10.00 71.00 11.97 70.01 L59.98 46.01 Q64.00 44.00 68.02 46.01 L100.03 62.01 Q102.00 63.00 102.00 65.21 L102.00 65.59 Q102.00 67.80 100.03 68.79 L52.02 92.79 Q48.00 94.80 43.98 92.79 L11.97 76.79 Q10.00 75.80 10.00 73.59 Z";
const ANALYTICS_PLATE_TOP =
  "M59.98 46.01 Q64.00 44.00 68.02 46.01 L97.98 60.99 Q102.00 63.00 97.98 65.01 L52.02 87.99 Q48.00 90.00 43.98 87.99 L14.02 73.01 Q10.00 71.00 14.02 68.99 Z";
const ANALYTICS_GRID_1 = "M25.50 73.75 L69.50 51.75";
const ANALYTICS_GRID_2 = "M36.50 79.25 L80.50 57.25";
// Back-to-front painter's order: bar-2 (middle) before bar-1 (front-left) so
// closer bars cleanly occlude further bars in isometric 3D space.
const ANALYTICS_GROUNDED_BARS = [
  {
    frontCrease: "M58.00 52.50 L58.00 72.10",
    id: "bar-2",
    silhouette:
      "M47.80 48.30 Q47.80 47.00 48.96 46.42 L56.21 42.79 Q58.00 41.90 59.79 42.79 L67.04 46.42 Q68.20 47.00 68.20 48.30 L68.20 66.70 Q68.20 68.00 67.04 68.58 L59.79 72.21 Q58.00 73.10 56.21 72.21 L48.96 68.58 Q47.80 68.00 47.80 66.70 Z",
    top: "M56.21 42.79 Q58.00 41.90 59.79 42.79 L66.41 46.11 Q68.20 47.00 66.41 47.89 L59.79 51.21 Q58.00 52.10 56.21 51.21 L49.59 47.89 Q47.80 47.00 49.59 46.11 Z",
  },
  {
    frontCrease: "M42.00 69.50 L42.00 80.10",
    id: "bar-1",
    silhouette:
      "M31.80 65.30 Q31.80 64.00 32.96 63.42 L40.21 59.79 Q42.00 58.90 43.79 59.79 L51.04 63.42 Q52.20 64.00 52.20 65.30 L52.20 74.70 Q52.20 76.00 51.04 76.58 L43.79 80.21 Q42.00 81.10 40.21 80.21 L32.96 76.58 Q31.80 76.00 31.80 74.70 Z",
    top: "M40.21 59.79 Q42.00 58.90 43.79 59.79 L50.41 63.11 Q52.20 64.00 50.41 64.89 L43.79 68.21 Q42.00 69.10 40.21 68.21 L33.59 64.89 Q31.80 64.00 33.59 63.11 Z",
  },
] as const;
const ANALYTICS_BAR_3_SLOT =
  "M72.21 55.59 Q74.00 54.70 75.79 55.59 L82.81 59.11 Q84.60 60.00 82.81 60.89 L75.79 64.41 Q74.00 65.30 72.21 64.41 L65.19 60.89 Q63.40 60.00 65.19 59.11 Z";
const ANALYTICS_BAR_3_SILHOUETTE =
  "M63.40 22.87 Q63.40 21.50 64.62 20.89 L72.12 17.14 Q74.00 16.20 75.88 17.14 L83.38 20.89 Q84.60 21.50 84.60 22.87 L84.60 49.13 Q84.60 50.50 83.38 51.11 L75.88 54.86 Q74.00 55.80 72.12 54.86 L64.62 51.11 Q63.40 50.50 63.40 49.13 Z";
const ANALYTICS_BAR_3_TOP =
  "M72.12 17.14 Q74.00 16.20 75.88 17.14 L82.72 20.56 Q84.60 21.50 82.72 22.44 L75.88 25.86 Q74.00 26.80 72.12 25.86 L65.28 22.44 Q63.40 21.50 65.28 20.56 Z";
const ANALYTICS_BAR_3_CREASE = "M74.00 27.20 L74.00 54.80";

// ---------------------------------------------------------------------------
// 6. Blogs — stacked editorial sheets + docking article draft
// ---------------------------------------------------------------------------

const BLOGS_SHEET_1_SILHOUETTE =
  "M15.00 70.66 Q15.00 69.00 16.48 68.26 L45.78 53.61 Q49.00 52.00 52.22 53.61 L85.52 70.26 Q87.00 71.00 87.00 72.66 L87.00 72.94 Q87.00 74.60 85.52 75.34 L56.22 89.99 Q53.00 91.60 49.78 89.99 L16.48 73.34 Q15.00 72.60 15.00 70.94 Z";
const BLOGS_SHEET_1_TOP =
  "M45.78 53.61 Q49.00 52.00 52.22 53.61 L83.78 69.39 Q87.00 71.00 83.78 72.61 L56.22 86.39 Q53.00 88.00 49.78 86.39 L18.22 70.61 Q15.00 69.00 18.22 67.39 Z";
const BLOGS_SHEET_2_SILHOUETTE =
  "M20.00 58.66 Q20.00 57.00 21.48 56.26 L50.78 41.61 Q54.00 40.00 57.22 41.61 L90.52 58.26 Q92.00 59.00 92.00 60.66 L92.00 60.94 Q92.00 62.60 90.52 63.34 L61.22 77.99 Q58.00 79.60 54.78 77.99 L21.48 61.34 Q20.00 60.60 20.00 58.94 Z";
const BLOGS_SHEET_2_TOP =
  "M50.78 41.61 Q54.00 40.00 57.22 41.61 L88.78 57.39 Q92.00 59.00 88.78 60.61 L61.22 74.39 Q58.00 76.00 54.78 74.39 L23.22 58.61 Q20.00 57.00 23.22 55.39 Z";
const BLOGS_SHEET_2_LINES = ["M36.00 59.00 L57.00 48.50", "M43.00 62.50 L62.00 53.00"] as const;
const BLOGS_FLOAT_SILHOUETTE =
  "M25.50 31.91 Q25.50 30.25 26.98 29.51 L55.28 15.36 Q58.50 13.75 61.72 15.36 L93.02 31.01 Q94.50 31.75 94.50 33.41 L94.50 33.69 Q94.50 35.35 93.02 36.09 L64.72 50.24 Q61.50 51.85 58.28 50.24 L26.98 34.59 Q25.50 33.85 25.50 32.19 Z";
const BLOGS_FLOAT_TOP =
  "M55.28 15.36 Q58.50 13.75 61.72 15.36 L91.28 30.14 Q94.50 31.75 91.28 33.36 L64.72 46.64 Q61.50 48.25 58.28 46.64 L28.72 31.86 Q25.50 30.25 28.72 28.64 Z";
const BLOGS_HEADLINE_LINE = "M40.00 31.50 L55.00 24.00";
const BLOGS_BODY_LINES = ["M47.00 35.00 L68.00 24.50", "M53.00 38.00 L73.00 28.00"] as const;
const BLOGS_FOOTER_LINE = "M59.00 41.00 L72.50 34.25";

// ---------------------------------------------------------------------------
// 7. Notifications — calm chime pad + dashed ripple + docking alert banner
// ---------------------------------------------------------------------------

const NOTIF_BASE_SILHOUETTE =
  "M24.00 68.12 Q24.00 66.00 25.89 65.05 L51.98 52.01 Q56.00 50.00 60.02 52.01 L86.11 65.05 Q88.00 66.00 88.00 68.12 L88.00 68.48 Q88.00 70.60 86.11 71.55 L60.02 84.59 Q56.00 86.60 51.98 84.59 L25.89 71.55 Q24.00 70.60 24.00 68.48 Z";
const NOTIF_BASE_TOP =
  "M51.98 52.01 Q56.00 50.00 60.02 52.01 L83.98 63.99 Q88.00 66.00 83.98 68.01 L60.02 79.99 Q56.00 82.00 51.98 79.99 L28.02 68.01 Q24.00 66.00 28.02 63.99 Z";
const NOTIF_INNER_RING =
  "M53.32 56.84 Q56.00 55.50 58.68 56.84 L74.32 64.66 Q77.00 66.00 74.32 67.34 L58.68 75.16 Q56.00 76.50 53.32 75.16 L37.68 67.34 Q35.00 66.00 37.68 64.66 Z";
const NOTIF_FLOAT_SILHOUETTE =
  "M25.00 39.25 Q25.00 37.50 26.56 36.72 L61.42 19.29 Q65.00 17.50 68.58 19.29 L85.44 27.72 Q87.00 28.50 87.00 30.25 L87.00 30.55 Q87.00 32.30 85.44 33.08 L50.58 50.51 Q47.00 52.30 43.42 50.51 L26.56 42.08 Q25.00 41.30 25.00 39.55 Z";
const NOTIF_FLOAT_TOP =
  "M61.42 19.29 Q65.00 17.50 68.58 19.29 L83.42 26.71 Q87.00 28.50 83.42 30.29 L50.58 46.71 Q47.00 48.50 43.42 46.71 L28.58 39.29 Q25.00 37.50 28.58 35.71 Z";
const NOTIF_LINE_1 = "M46.50 35.25 L66.50 25.25";
const NOTIF_LINE_2 = "M52.50 38.25 L67.00 31.00";

// ---------------------------------------------------------------------------
// 8. Ads — isometric reach target pad + docking upward-trend boost card
// ---------------------------------------------------------------------------

const ADS_BASE_SILHOUETTE =
  "M14.00 69.12 Q14.00 67.00 15.89 66.05 L53.98 47.01 Q58.00 45.00 62.02 47.01 L96.11 64.05 Q98.00 65.00 98.00 67.12 L98.00 67.48 Q98.00 69.60 96.11 70.55 L58.02 89.59 Q54.00 91.60 49.98 89.59 L15.89 72.55 Q14.00 71.60 14.00 69.48 Z";
const ADS_BASE_TOP =
  "M53.98 47.01 Q58.00 45.00 62.02 47.01 L93.98 62.99 Q98.00 65.00 93.98 67.01 L58.02 84.99 Q54.00 87.00 49.98 84.99 L18.02 69.01 Q14.00 67.00 18.02 64.99 Z";
const ADS_INNER_TRACK =
  "M55.32 52.84 Q58.00 51.50 60.68 52.84 L82.32 63.66 Q85.00 65.00 82.32 66.34 L56.68 79.16 Q54.00 80.50 51.32 79.16 L29.68 68.34 Q27.00 67.00 29.68 65.66 Z";
const ADS_FLOAT_SILHOUETTE =
  "M24.00 34.84 Q24.00 33.00 25.65 32.18 L56.60 16.70 Q60.00 15.00 63.40 16.70 L86.35 28.18 Q88.00 29.00 88.00 30.84 L88.00 31.16 Q88.00 33.00 86.35 33.82 L55.40 49.30 Q52.00 51.00 48.60 49.30 L25.65 37.82 Q24.00 37.00 24.00 35.16 Z";
const ADS_FLOAT_TOP =
  "M56.60 16.70 Q60.00 15.00 63.40 16.70 L84.60 27.30 Q88.00 29.00 84.60 30.70 L55.40 45.30 Q52.00 47.00 48.60 45.30 L27.40 34.70 Q24.00 33.00 27.40 31.30 Z";
const ADS_TREND_LINE =
  "M51.00 39.50 L51.71 34.18 Q52.00 32.00 54.20 31.88 L58.80 31.62 Q61.00 31.50 61.00 29.30 L61.00 22.50";

/**
 * Animated flat isometric inbox tray with a docking message card for empty
 * Inbox states. Consumes semantic theme tokens so light and dark modes stay
 * crisp without `dark:` utility classes, and stops moving under reduced motion.
 */
const emptyInboxIllustration = <Msg>(h: Html.H<Msg>, options: EmptyIllustrationOptions = {}) =>
  h.svg
    .attr("data-slot", "empty-illustration-inbox")
    .class(cx("h-24 w-[108px] shrink-0 overflow-visible", options.className))
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      viewBox: "0 0 112 100",
    })
    .children(
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          h.path.attrs({
            d: INBOX_TRAY_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.45",
          }),
          h.path.attrs({
            d: INBOX_TRAY_BACK_CORNER,
            stroke: WIRE_FAINT,
            "stroke-width": "1.2",
          }),
          h.path.attrs({
            d: INBOX_TRAY_INNER_FLOOR,
            stroke: WIRE_FAINT,
            "stroke-width": "1.2",
          }),
          h.path.attrs({
            d: INBOX_TRAY_OUTER_TOP,
            fill: "none",
            stroke: WIRE_MUTED,
            "stroke-width": "1.45",
          }),
          h.path.attrs({
            d: INBOX_TRAY_INNER_RIM,
            fill: "none",
            stroke: WIRE_MUTED,
            "stroke-width": "1.35",
          }),
          h.path.attrs({
            d: INBOX_TRAY_FRONT_EDGE,
            stroke: WIRE_MUTED,
            "stroke-width": "1.45",
          }),
        ),
      h.g.class("empty-hover-dock").children(
        h.g
          .class("empty-dock-tilt")
          .attrs({
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
          .children(
            h.path.attrs({
              d: INBOX_ENVELOPE_OUTER,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.55",
            }),
            h.path.attrs({
              d: INBOX_ENVELOPE_FLAP,
              fill: "none",
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.45",
            }),
            h.ellipse.class("empty-dock-pulse").attrs({
              cx: "64",
              cy: "15",
              fill: ACCENT_BRAND,
              rx: "4.2",
              ry: "2.5",
              stroke: SURFACE_FILL,
              "stroke-width": "1.6",
            }),
          ),
      ),
    );

/**
 * Animated flat isometric channel lattice with a docking hexagonal node
 * poised above an open dashed slot for empty Channels states.
 */
const emptyChannelsIllustration = <Msg>(h: Html.H<Msg>, options: EmptyIllustrationOptions = {}) =>
  h.svg
    .attr("data-slot", "empty-illustration-channels")
    .class(cx("h-24 w-[108px] shrink-0 overflow-visible", options.className))
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      viewBox: "0 0 112 100",
    })
    .children(
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          ...CHANNELS_SOLID_TRACKS.map((d, index) =>
            h.path.key(`track-${String(index)}`).attrs({
              d,
              stroke: WIRE_FAINT,
              "stroke-width": "1.3",
            }),
          ),
          h.path.attrs({
            d: CHANNELS_DASHED_TRACK,
            stroke: WIRE_FAINT,
            "stroke-dasharray": "2.6 2.8",
            "stroke-width": "1.3",
          }),
        ),
      h.path.attrs({
        d: CHANNELS_DASHED_SLOT,
        fill: SURFACE_FILL,
        stroke: WIRE_MUTED,
        "stroke-dasharray": "2.6 2.8",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-width": "1.35",
      }),
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          ...CHANNELS_GROUNDED_TILES.flatMap((tile) => [
            h.path.key(`${tile.id}-body`).attrs({
              d: tile.silhouette,
              fill: SURFACE_FILL,
              stroke: WIRE_MUTED,
              "stroke-width": "1.4",
            }),
            h.path.key(`${tile.id}-top`).attrs({
              d: tile.top,
              fill: SURFACE_FILL,
              stroke: WIRE_MUTED,
              "stroke-width": "1.4",
            }),
          ]),
        ),
      h.g.class("empty-hover-dock").children(
        h.g
          .class("empty-dock-tilt")
          .attrs({
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
          .children(
            h.path.attrs({
              d: CHANNELS_FLOATING_SILHOUETTE,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.55",
            }),
            h.path.attrs({
              d: CHANNELS_FLOATING_TOP,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.55",
            }),
            h.path.class("empty-dock-pulse").attrs({
              d: CHANNELS_SIGNAL_ARC,
              stroke: ACCENT_BRAND,
              "stroke-width": "1.65",
            }),
            h.circle.class("empty-dock-pulse").attrs({
              cx: "92.5",
              cy: "30.8",
              fill: ACCENT_BRAND,
              r: "1.75",
            }),
          ),
      ),
    );

/**
 * Animated flat isometric publishing calendar with a docking post card poised
 * above an open scheduled slot for empty Posts states.
 */
const emptyPostsIllustration = <Msg>(h: Html.H<Msg>, options: EmptyIllustrationOptions = {}) =>
  h.svg
    .attr("data-slot", "empty-illustration-posts")
    .class(cx("h-24 w-[108px] shrink-0 overflow-visible", options.className))
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      viewBox: "0 0 112 100",
    })
    .children(
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          h.path.attrs({
            d: POSTS_BOARD_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.45",
          }),
          h.path.attrs({
            d: POSTS_BOARD_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.45",
          }),
          h.path.attrs({
            d: POSTS_HEADER_LINE,
            stroke: WIRE_MUTED,
            "stroke-width": "1.25",
          }),
          ...POSTS_GRID_LINES.map((d, index) =>
            h.path.key(`grid-${String(index)}`).attrs({
              d,
              stroke: WIRE_FAINT,
              "stroke-width": "1.15",
            }),
          ),
          ...POSTS_PILL_LINES.map((d, index) =>
            h.path.key(`pill-${String(index)}`).attrs({
              d,
              stroke: WIRE_MUTED,
              "stroke-width": "1.6",
            }),
          ),
          h.path.attrs({
            d: POSTS_DASHED_SLOT,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-dasharray": "2.4 2.6",
            "stroke-width": "1.25",
          }),
        ),
      h.g.class("empty-hover-dock").children(
        h.g
          .class("empty-dock-tilt")
          .attrs({
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
          .children(
            h.path.attrs({
              d: POSTS_CARD_SILHOUETTE,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: POSTS_CARD_TOP,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: POSTS_CARD_LINE_1,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.35",
            }),
            h.path.attrs({
              d: POSTS_CARD_LINE_2,
              stroke: WIRE_MUTED,
              "stroke-width": "1.35",
            }),
            h.ellipse.class("empty-dock-pulse").attrs({
              cx: "66",
              cy: "17.5",
              fill: ACCENT_BRAND,
              rx: "3.8",
              ry: "2.3",
              stroke: SURFACE_FILL,
              "stroke-width": "1.5",
            }),
          ),
      ),
    );

/**
 * Animated flat isometric media deck with a docking hero gallery frame for
 * empty Media library and Studio clip states.
 */
const emptyMediaIllustration = <Msg>(h: Html.H<Msg>, options: EmptyIllustrationOptions = {}) =>
  h.svg
    .attr("data-slot", "empty-illustration-media")
    .class(cx("h-24 w-[108px] shrink-0 overflow-visible", options.className))
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      viewBox: "0 0 112 100",
    })
    .children(
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          h.path.attrs({
            d: MEDIA_BASE_1_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_FAINT,
            "stroke-width": "1.35",
          }),
          h.path.attrs({
            d: MEDIA_BASE_1_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_FAINT,
            "stroke-width": "1.35",
          }),
          h.path.attrs({
            d: MEDIA_BASE_2_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: MEDIA_BASE_2_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: MEDIA_BASE_2_INNER,
            fill: "none",
            stroke: WIRE_FAINT,
            "stroke-dasharray": "2.4 2.6",
            "stroke-width": "1.15",
          }),
        ),
      h.g.class("empty-hover-dock").children(
        h.g
          .class("empty-dock")
          .attrs({
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
          .children(
            h.path.attrs({
              d: MEDIA_FLOAT_SILHOUETTE,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.55",
            }),
            h.path.attrs({
              d: MEDIA_FLOAT_TOP,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.55",
            }),
            h.path.attrs({
              d: MEDIA_HORIZON,
              fill: "none",
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.35",
            }),
            h.ellipse.class("empty-dock-pulse").attrs({
              cx: "43",
              cy: "30",
              fill: ACCENT_BRAND,
              rx: "3.4",
              ry: "2.1",
            }),
          ),
      ),
    );

/**
 * Animated flat isometric chart stage with a docking tall bar prism poised
 * above its dashed footprint for empty Analytics board states.
 */
const emptyAnalyticsIllustration = <Msg>(h: Html.H<Msg>, options: EmptyIllustrationOptions = {}) =>
  h.svg
    .attr("data-slot", "empty-illustration-analytics")
    .class(cx("h-24 w-[108px] shrink-0 overflow-visible", options.className))
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      viewBox: "0 0 112 100",
    })
    .children(
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          h.path.attrs({
            d: ANALYTICS_PLATE_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: ANALYTICS_PLATE_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: ANALYTICS_GRID_1,
            stroke: WIRE_FAINT,
            "stroke-width": "1.15",
          }),
          h.path.attrs({
            d: ANALYTICS_GRID_2,
            stroke: WIRE_FAINT,
            "stroke-width": "1.15",
          }),
          h.path.attrs({
            d: ANALYTICS_BAR_3_SLOT,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-dasharray": "2.4 2.6",
            "stroke-width": "1.25",
          }),
        ),
      // Bar 3 sits back-right, so render it before Bar 2 & Bar 1 for true
      // back-to-front isometric occlusion during the dock transition.
      h.g.class("empty-hover-dock").children(
        h.g
          .class("empty-dock")
          .attrs({
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
          .children(
            h.path.attrs({
              d: ANALYTICS_BAR_3_SILHOUETTE,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: ANALYTICS_BAR_3_TOP,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: ANALYTICS_BAR_3_CREASE,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.35",
            }),
            h.ellipse.class("empty-dock-pulse").attrs({
              cx: "74",
              cy: "21.5",
              fill: ACCENT_BRAND,
              rx: "3.2",
              ry: "1.9",
            }),
          ),
      ),
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          ...ANALYTICS_GROUNDED_BARS.flatMap((bar) => [
            h.path.key(`${bar.id}-body`).attrs({
              d: bar.silhouette,
              fill: SURFACE_FILL,
              stroke: WIRE_MUTED,
              "stroke-width": "1.4",
            }),
            h.path.key(`${bar.id}-top`).attrs({
              d: bar.top,
              fill: SURFACE_FILL,
              stroke: WIRE_MUTED,
              "stroke-width": "1.4",
            }),
            h.path.key(`${bar.id}-crease`).attrs({
              d: bar.frontCrease,
              stroke: WIRE_MUTED,
              "stroke-width": "1.3",
            }),
          ]),
        ),
    );

/**
 * Animated flat isometric stacked editorial sheets with a docking draft sheet
 * for empty Blogs and Articles states.
 */
const emptyBlogsIllustration = <Msg>(h: Html.H<Msg>, options: EmptyIllustrationOptions = {}) =>
  h.svg
    .attr("data-slot", "empty-illustration-blogs")
    .class(cx("h-24 w-[108px] shrink-0 overflow-visible", options.className))
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      viewBox: "0 0 112 100",
    })
    .children(
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          h.path.attrs({
            d: BLOGS_SHEET_1_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_FAINT,
            "stroke-width": "1.35",
          }),
          h.path.attrs({
            d: BLOGS_SHEET_1_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_FAINT,
            "stroke-width": "1.35",
          }),
          h.path.attrs({
            d: BLOGS_SHEET_2_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: BLOGS_SHEET_2_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          ...BLOGS_SHEET_2_LINES.map((d, index) =>
            h.path.key(`base-line-${String(index)}`).attrs({
              d,
              stroke: WIRE_FAINT,
              "stroke-width": "1.2",
            }),
          ),
        ),
      h.g.class("empty-hover-dock").children(
        h.g
          .class("empty-dock-tilt")
          .attrs({
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
          .children(
            h.path.attrs({
              d: BLOGS_FLOAT_SILHOUETTE,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: BLOGS_FLOAT_TOP,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: BLOGS_HEADLINE_LINE,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.55",
            }),
            ...BLOGS_BODY_LINES.map((d, index) =>
              h.path.key(`body-line-${String(index)}`).attrs({
                d,
                stroke: WIRE_MUTED,
                "stroke-width": "1.25",
              }),
            ),
            h.path.attrs({
              d: BLOGS_FOOTER_LINE,
              stroke: WIRE_FAINT,
              "stroke-width": "1.25",
            }),
            h.ellipse.class("empty-dock-pulse").attrs({
              cx: "60",
              cy: "21.5",
              fill: ACCENT_BRAND,
              rx: "3.4",
              ry: "2.0",
            }),
          ),
      ),
    );

/**
 * Animated flat isometric chime pad with a dashed ripple ring and docking
 * notification banner for empty Notifications states.
 */
const emptyNotificationsIllustration = <Msg>(
  h: Html.H<Msg>,
  options: EmptyIllustrationOptions = {},
) =>
  h.svg
    .attr("data-slot", "empty-illustration-notifications")
    .class(cx("h-24 w-[108px] shrink-0 overflow-visible", options.className))
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      viewBox: "0 0 112 100",
    })
    .children(
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          h.ellipse.attrs({
            cx: "56",
            cy: "69",
            rx: "37",
            ry: "18.5",
            stroke: WIRE_FAINT,
            "stroke-dasharray": "2.8 3.2",
            "stroke-width": "1.25",
          }),
          h.path.attrs({
            d: NOTIF_BASE_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: NOTIF_BASE_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: NOTIF_INNER_RING,
            fill: "none",
            stroke: WIRE_FAINT,
            "stroke-width": "1.2",
          }),
        ),
      h.g.class("empty-hover-dock").children(
        h.g
          .class("empty-dock")
          .attrs({
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
          .children(
            h.path.attrs({
              d: NOTIF_FLOAT_SILHOUETTE,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: NOTIF_FLOAT_TOP,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: NOTIF_LINE_1,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.35",
            }),
            h.path.attrs({
              d: NOTIF_LINE_2,
              stroke: WIRE_MUTED,
              "stroke-width": "1.25",
            }),
            h.ellipse.class("empty-dock-pulse").attrs({
              cx: "43",
              cy: "40",
              fill: ACCENT_BRAND,
              rx: "3.6",
              ry: "2.1",
            }),
          ),
      ),
    );

/**
 * Animated flat isometric reach pad with a docking upward-trend boost card for
 * empty Ads states.
 */
const emptyAdsIllustration = <Msg>(h: Html.H<Msg>, options: EmptyIllustrationOptions = {}) =>
  h.svg
    .attr("data-slot", "empty-illustration-ads")
    .class(cx("h-24 w-[108px] shrink-0 overflow-visible", options.className))
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      viewBox: "0 0 112 100",
    })
    .children(
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          h.path.attrs({
            d: ADS_BASE_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: ADS_BASE_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: ADS_INNER_TRACK,
            fill: "none",
            stroke: WIRE_FAINT,
            "stroke-dasharray": "2.4 2.6",
            "stroke-width": "1.2",
          }),
        ),
      h.g.class("empty-hover-dock").children(
        h.g
          .class("empty-dock-tilt")
          .attrs({
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
          .children(
            h.path.attrs({
              d: ADS_FLOAT_SILHOUETTE,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.55",
            }),
            h.path.attrs({
              d: ADS_FLOAT_TOP,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.55",
            }),
            h.path.attrs({
              d: ADS_TREND_LINE,
              fill: "none",
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.45",
            }),
            h.ellipse.class("empty-dock-pulse").attrs({
              cx: "61",
              cy: "22.5",
              fill: ACCENT_BRAND,
              rx: "3.5",
              ry: "2.1",
            }),
          ),
      ),
    );

// ---------------------------------------------------------------------------
// 9. Reviews — isometric review card plinth + docking 5-point star badge
// ---------------------------------------------------------------------------

const REVIEWS_BASE_SILHOUETTE =
  "M12.00 70.21 Q12.00 68.00 13.97 67.01 L55.98 46.01 Q60.00 44.00 64.02 46.01 L98.03 63.01 Q100.00 64.00 100.00 66.21 L100.00 66.59 Q100.00 68.80 98.03 69.79 L56.02 90.79 Q52.00 92.80 47.98 90.79 L13.97 73.79 Q12.00 72.80 12.00 70.59 Z";
const REVIEWS_BASE_TOP =
  "M55.98 46.01 Q60.00 44.00 64.02 46.01 L95.98 61.99 Q100.00 64.00 95.98 66.01 L56.02 85.99 Q52.00 88.00 47.98 85.99 L16.02 70.01 Q12.00 68.00 16.02 65.99 Z";
const REVIEWS_LINE_1 = "M46.00 76.00 L74.00 62.00";
const REVIEWS_LINE_2 = "M52.50 79.25 L71.50 69.75";
const REVIEWS_DASHED_SLOT =
  "M51.50 53.75 Q54.00 52.50 56.50 53.75 L68.50 59.75 Q71.00 61.00 68.50 62.25 L56.50 68.25 Q54.00 69.50 51.50 68.25 L39.50 62.25 Q37.00 61.00 39.50 59.75 Z";
const REVIEWS_FLOAT_SILHOUETTE =
  "M34.00 27.84 Q34.00 26.00 35.65 25.18 L56.78 14.61 Q60.00 13.00 63.22 14.61 L84.35 25.18 Q86.00 26.00 86.00 27.84 L86.00 28.16 Q86.00 30.00 84.35 30.82 L63.22 41.39 Q60.00 43.00 56.78 41.39 L35.65 30.82 Q34.00 30.00 34.00 28.16 Z";
const REVIEWS_FLOAT_TOP =
  "M56.78 14.61 Q60.00 13.00 63.22 14.61 L82.78 24.39 Q86.00 26.00 82.78 27.61 L63.22 37.39 Q60.00 39.00 56.78 37.39 L37.22 27.61 Q34.00 26.00 37.22 24.39 Z";
const REVIEWS_STAR =
  "M53.22 23.07 Q52.59 22.30 53.57 22.50 L58.28 23.46 Q59.26 23.66 60.18 23.27 L63.84 21.72 Q64.76 21.33 64.61 22.32 L64.37 23.93 Q64.23 24.92 65.18 25.22 L69.40 26.52 Q70.35 26.82 69.36 26.94 L64.35 27.56 Q63.35 27.68 62.91 28.57 L62.08 30.28 Q61.64 31.18 60.86 30.55 L58.62 28.74 Q57.85 28.11 56.85 28.15 L51.66 28.34 Q50.66 28.38 51.52 27.87 L54.45 26.14 Q55.32 25.63 54.68 24.85 Z";

// ---------------------------------------------------------------------------
// 10. Messages — isometric chat thread bubbles + docking reply card
// ---------------------------------------------------------------------------

const MESSAGES_BASE_SILHOUETTE =
  "M16.00 71.52 Q16.00 69.50 17.81 68.59 L55.53 49.74 Q60.00 47.50 64.47 49.74 L88.19 61.59 Q90.00 62.50 90.00 64.52 L90.00 64.88 Q90.00 66.90 88.22 67.87 L49.23 89.23 Q48.00 89.90 46.75 89.27 L17.81 74.81 Q16.00 73.90 16.00 71.88 Z";
const MESSAGES_BASE_TOP =
  "M55.53 49.74 Q60.00 47.50 64.47 49.74 L85.53 60.26 Q90.00 62.50 85.61 64.90 L49.23 84.83 Q48.00 85.50 46.75 84.87 L20.47 71.74 Q16.00 69.50 20.47 67.26 Z";
const MESSAGES_BASE_LINE_1 = "M37.00 70.00 L62.00 57.50";
const MESSAGES_BASE_LINE_2 = "M44.00 73.50 L61.00 65.00";
const MESSAGES_FLOAT_SILHOUETTE =
  "M25.50 36.09 Q25.50 34.25 27.15 33.43 L61.39 16.31 Q65.50 14.25 69.61 16.31 L93.74 28.37 Q94.50 28.75 94.50 29.59 L94.50 31.91 Q94.50 32.75 93.73 33.10 L56.69 49.85 Q52.50 51.75 48.39 49.69 L27.15 39.07 Q25.50 38.25 25.50 36.41 Z";
const MESSAGES_FLOAT_TOP =
  "M61.39 16.31 Q65.50 14.25 69.61 16.31 L93.34 28.17 Q94.50 28.75 93.32 29.29 L56.69 45.85 Q52.50 47.75 48.39 45.69 L29.61 36.31 Q25.50 34.25 29.61 32.19 Z";

// ---------------------------------------------------------------------------
// 11. Search — isometric index plate + docking magnifier lens
// ---------------------------------------------------------------------------

const SEARCH_BASE_SILHOUETTE =
  "M12.00 71.12 Q12.00 69.00 13.89 68.05 L55.98 47.01 Q60.00 45.00 64.02 47.01 L98.11 64.05 Q100.00 65.00 100.00 67.12 L100.00 67.48 Q100.00 69.60 98.11 70.55 L56.02 91.59 Q52.00 93.60 47.98 91.59 L13.89 74.55 Q12.00 73.60 12.00 71.48 Z";
const SEARCH_BASE_TOP =
  "M55.98 47.01 Q60.00 45.00 64.02 47.01 L95.98 62.99 Q100.00 65.00 95.98 67.01 L56.02 86.99 Q52.00 89.00 47.98 86.99 L16.02 71.01 Q12.00 69.00 16.02 66.99 Z";
const SEARCH_ROWS = [
  "M30.00 70.00 L62.00 54.00",
  "M40.00 75.00 L66.00 62.00",
  "M50.00 80.00 L80.00 65.00",
] as const;
const SEARCH_HANDLE = "M67.50 34.80 L80.50 41.30";

// ---------------------------------------------------------------------------
// 12. Automations — isometric flow pipeline + docking trigger node
// ---------------------------------------------------------------------------

const AUTO_TRACK = "M32.00 76.00 L52.42 65.79 Q56.00 64.00 59.58 62.21 L80.00 52.00";
const AUTO_BRANCH = "M56.00 64.00 L67.42 69.71 Q71.00 71.50 74.58 69.71 L87.00 63.50";
const AUTO_RIGHT_SILHOUETTE =
  "M61.00 53.82 Q61.00 52.00 62.63 51.19 L77.50 43.75 Q80.00 42.50 82.50 43.75 L97.37 51.19 Q99.00 52.00 99.00 53.82 L99.00 54.38 Q99.00 56.20 97.37 57.01 L82.50 64.45 Q80.00 65.70 77.50 64.45 L62.63 57.01 Q61.00 56.20 61.00 54.38 Z";
const AUTO_RIGHT_TOP =
  "M77.50 43.75 Q80.00 42.50 82.50 43.75 L96.50 50.75 Q99.00 52.00 96.50 53.25 L82.50 60.25 Q80.00 61.50 77.50 60.25 L63.50 53.25 Q61.00 52.00 63.50 50.75 Z";
const AUTO_MID_SLOT =
  "M53.32 54.84 Q56.00 53.50 58.68 54.84 L74.32 62.66 Q77.00 64.00 74.32 65.34 L58.68 73.16 Q56.00 74.50 53.32 73.16 L37.68 65.34 Q35.00 64.00 37.68 62.66 Z";
const AUTO_LEFT_SILHOUETTE =
  "M13.00 77.82 Q13.00 76.00 14.63 75.19 L29.50 67.75 Q32.00 66.50 34.50 67.75 L49.37 75.19 Q51.00 76.00 51.00 77.82 L51.00 78.38 Q51.00 80.20 49.37 81.01 L34.50 88.45 Q32.00 89.70 29.50 88.45 L14.63 81.01 Q13.00 80.20 13.00 78.38 Z";
const AUTO_LEFT_TOP =
  "M29.50 67.75 Q32.00 66.50 34.50 67.75 L48.50 74.75 Q51.00 76.00 48.50 77.25 L34.50 84.25 Q32.00 85.50 29.50 84.25 L15.50 77.25 Q13.00 76.00 15.50 74.75 Z";
const AUTO_FLOAT_SILHOUETTE =
  "M33.00 31.93 Q33.00 30.00 34.73 29.14 L53.14 19.93 Q56.00 18.50 58.86 19.93 L77.27 29.14 Q79.00 30.00 79.00 31.93 L79.00 32.27 Q79.00 34.20 77.27 35.06 L58.86 44.27 Q56.00 45.70 53.14 44.27 L34.73 35.06 Q33.00 34.20 33.00 32.27 Z";
const AUTO_FLOAT_TOP =
  "M53.14 19.93 Q56.00 18.50 58.86 19.93 L76.14 28.57 Q79.00 30.00 76.14 31.43 L58.86 40.07 Q56.00 41.50 53.14 40.07 L35.86 31.43 Q33.00 30.00 35.86 28.57 Z";
const AUTO_GLYPH = "M49.00 29.50 L59.82 27.70 Q61.00 27.50 60.33 28.50 L57.00 33.50";

// ---------------------------------------------------------------------------
// 13. Assistant — isometric skill deck + docking 4-point sparkle tile
// ---------------------------------------------------------------------------

const ASSISTANT_BASE_1_SILHOUETTE =
  "M17.00 73.84 Q17.00 72.00 18.65 71.18 L49.24 55.88 Q53.00 54.00 56.76 55.88 L87.35 71.18 Q89.00 72.00 89.00 73.84 L89.00 74.16 Q89.00 76.00 87.35 76.82 L56.76 92.12 Q53.00 94.00 49.24 92.12 L18.65 76.82 Q17.00 76.00 17.00 74.16 Z";
const ASSISTANT_BASE_1_TOP =
  "M49.24 55.88 Q53.00 54.00 56.76 55.88 L85.24 70.12 Q89.00 72.00 85.24 73.88 L56.76 88.12 Q53.00 90.00 49.24 88.12 L20.76 73.88 Q17.00 72.00 20.76 70.12 Z";
const ASSISTANT_BASE_2_SILHOUETTE =
  "M20.00 61.84 Q20.00 60.00 21.65 59.18 L52.24 43.88 Q56.00 42.00 59.76 43.88 L90.35 59.18 Q92.00 60.00 92.00 61.84 L92.00 62.16 Q92.00 64.00 90.35 64.82 L59.76 80.12 Q56.00 82.00 52.24 80.12 L21.65 64.82 Q20.00 64.00 20.00 62.16 Z";
const ASSISTANT_BASE_2_TOP =
  "M52.24 43.88 Q56.00 42.00 59.76 43.88 L88.24 58.12 Q92.00 60.00 88.24 61.88 L59.76 76.12 Q56.00 78.00 52.24 76.12 L23.76 61.88 Q20.00 60.00 23.76 58.12 Z";
const ASSISTANT_SLOT =
  "M53.50 50.25 Q56.00 49.00 58.50 50.25 L75.50 58.75 Q78.00 60.00 75.50 61.25 L58.50 69.75 Q56.00 71.00 53.50 69.75 L36.50 61.25 Q34.00 60.00 36.50 58.75 Z";
const ASSISTANT_FLOAT_SILHOUETTE =
  "M28.00 30.84 Q28.00 29.00 29.65 28.18 L54.60 15.70 Q58.00 14.00 61.40 15.70 L86.35 28.18 Q88.00 29.00 88.00 30.84 L88.00 31.16 Q88.00 33.00 86.35 33.82 L61.40 46.30 Q58.00 48.00 54.60 46.30 L29.65 33.82 Q28.00 33.00 28.00 31.16 Z";
const ASSISTANT_FLOAT_TOP =
  "M54.60 15.70 Q58.00 14.00 61.40 15.70 L84.60 27.30 Q88.00 29.00 84.60 30.70 L61.40 42.30 Q58.00 44.00 54.60 42.30 L31.40 30.70 Q28.00 29.00 31.40 27.30 Z";
const ASSISTANT_SPARKLE =
  "M66.06 24.77 Q66.92 24.54 66.26 25.15 L62.75 28.39 Q62.09 29.00 62.75 29.61 L66.26 32.85 Q66.92 33.46 66.06 33.23 L58.87 31.28 Q58.00 31.04 57.13 31.28 L49.94 33.23 Q49.08 33.46 49.74 32.85 L53.25 29.61 Q53.91 29.00 53.25 28.39 L49.74 25.15 Q49.08 24.54 49.94 24.77 L57.13 26.72 Q58.00 26.96 58.87 26.72 Z";

// ---------------------------------------------------------------------------
// 14. Security — isometric vault base + docking API key card
// ---------------------------------------------------------------------------

const SECURITY_BASE_SILHOUETTE =
  "M14.00 69.21 Q14.00 67.00 15.97 66.01 L53.98 47.01 Q58.00 45.00 62.02 47.01 L96.03 64.01 Q98.00 65.00 98.00 67.21 L98.00 67.59 Q98.00 69.80 96.03 70.79 L58.02 89.79 Q54.00 91.80 49.98 89.79 L15.97 72.79 Q14.00 71.80 14.00 69.59 Z";
const SECURITY_BASE_TOP =
  "M53.98 47.01 Q58.00 45.00 62.02 47.01 L93.98 62.99 Q98.00 65.00 93.98 67.01 L58.02 84.99 Q54.00 87.00 49.98 84.99 L18.02 69.01 Q14.00 67.00 18.02 64.99 Z";
const SECURITY_INNER =
  "M55.32 52.84 Q58.00 51.50 60.68 52.84 L82.32 63.66 Q85.00 65.00 82.32 66.34 L56.68 79.16 Q54.00 80.50 51.32 79.16 L29.68 68.34 Q27.00 67.00 29.68 65.66 Z";
const SECURITY_SLOT =
  "M58.03 58.48 Q60.00 57.50 61.97 58.48 L71.03 63.02 Q73.00 64.00 71.03 64.98 L53.97 73.52 Q52.00 74.50 50.03 73.52 L40.97 68.98 Q39.00 68.00 40.97 67.02 Z";
const SECURITY_FLOAT_SILHOUETTE =
  "M25.00 34.84 Q25.00 33.00 26.65 32.18 L58.60 16.20 Q62.00 14.50 65.40 16.20 L85.35 26.18 Q87.00 27.00 87.00 28.84 L87.00 29.16 Q87.00 31.00 85.35 31.82 L53.40 47.80 Q50.00 49.50 46.60 47.80 L26.65 37.82 Q25.00 37.00 25.00 35.16 Z";
const SECURITY_FLOAT_TOP =
  "M58.60 16.20 Q62.00 14.50 65.40 16.20 L83.60 25.30 Q87.00 27.00 83.60 28.70 L53.40 43.80 Q50.00 45.50 46.60 43.80 L28.40 34.70 Q25.00 33.00 28.40 31.30 Z";
const SECURITY_KEY_STEM = "M52.50 31.75 L66.50 24.75";
const SECURITY_KEY_TOOTH_1 = "M61.50 27.25 L66.00 29.50";
const SECURITY_KEY_TOOTH_2 = "M65.50 25.25 L69.00 27.00";

// ---------------------------------------------------------------------------
// 15. Webhooks — isometric endpoint dock + docking payload packet
// ---------------------------------------------------------------------------

const WEBHOOKS_TRACK_1 = "M76.00 57.00 L86.00 52.00";
const WEBHOOKS_TRACK_2 = "M32.00 79.00 L22.00 84.00";
const WEBHOOKS_BASE_SILHOUETTE =
  "M14.00 72.12 Q14.00 70.00 15.89 69.05 L54.24 49.88 Q58.00 48.00 61.76 49.88 L92.11 65.05 Q94.00 66.00 94.00 68.12 L94.00 68.48 Q94.00 70.60 92.11 71.55 L53.76 90.72 Q50.00 92.60 46.24 90.72 L15.89 75.55 Q14.00 74.60 14.00 72.48 Z";
const WEBHOOKS_BASE_TOP =
  "M54.24 49.88 Q58.00 48.00 61.76 49.88 L90.24 64.12 Q94.00 66.00 90.24 67.88 L53.76 86.12 Q50.00 88.00 46.24 86.12 L17.76 71.88 Q14.00 70.00 17.76 68.12 Z";
const WEBHOOKS_SLOT =
  "M53.50 58.25 Q56.00 57.00 58.50 58.25 L73.50 65.75 Q76.00 67.00 73.50 68.25 L54.50 77.75 Q52.00 79.00 49.50 77.75 L34.50 70.25 Q32.00 69.00 34.50 67.75 Z";
const WEBHOOKS_FLOAT_SILHOUETTE =
  "M29.50 33.18 Q29.50 31.25 31.23 30.39 L57.46 17.27 Q60.50 15.75 63.54 17.27 L84.77 27.89 Q86.50 28.75 86.50 30.68 L86.50 31.02 Q86.50 32.95 84.77 33.81 L58.54 46.93 Q55.50 48.45 52.46 46.93 L31.23 36.31 Q29.50 35.45 29.50 33.52 Z";
const WEBHOOKS_FLOAT_TOP =
  "M57.46 17.27 Q60.50 15.75 63.54 17.27 L83.46 27.23 Q86.50 28.75 83.46 30.27 L58.54 42.73 Q55.50 44.25 52.46 42.73 L32.54 32.77 Q29.50 31.25 32.54 29.73 Z";
const WEBHOOKS_LEFT_ANGLE = "M51.00 29.50 L50.22 33.02 Q50.00 34.00 51.00 33.94 L59.00 33.50";
const WEBHOOKS_RIGHT_ANGLE = "M57.00 26.50 L65.00 26.06 Q66.00 26.00 65.78 26.98 L65.00 30.50";
const WEBHOOKS_SIGNAL_ARC = "M91.0 20.6 A8.8 8.8 0 0 1 90.6 31.4";

// ---------------------------------------------------------------------------
// 16. Links — isometric link plinth + docking interlocking capsule
// ---------------------------------------------------------------------------

const LINKS_BASE_SILHOUETTE =
  "M14.00 73.02 Q14.00 71.00 15.81 70.09 L57.98 49.01 Q62.00 47.00 66.02 49.01 L96.19 64.09 Q98.00 65.00 98.00 67.02 L98.00 67.38 Q98.00 69.40 96.19 70.31 L54.02 91.39 Q50.00 93.40 45.98 91.39 L15.81 76.31 Q14.00 75.40 14.00 73.38 Z";
const LINKS_BASE_TOP =
  "M57.98 49.01 Q62.00 47.00 66.02 49.01 L93.98 62.99 Q98.00 65.00 93.98 67.01 L54.02 86.99 Q50.00 89.00 45.98 86.99 L18.02 73.01 Q14.00 71.00 18.02 68.99 Z";
const LINKS_RIGHT_SLOT =
  "M65.53 55.74 Q70.00 53.50 74.47 55.74 L80.53 58.76 Q85.00 61.00 80.53 63.24 L66.47 70.26 Q62.00 72.50 57.53 70.26 L51.47 67.24 Q47.00 65.00 51.47 62.76 Z";
const LINKS_LEFT_OUTER =
  "M45.53 65.74 Q50.00 63.50 54.47 65.74 L60.53 68.76 Q65.00 71.00 60.53 73.24 L46.47 80.26 Q42.00 82.50 37.53 80.26 L31.47 77.24 Q27.00 75.00 31.47 72.76 Z";
const LINKS_LEFT_INNER =
  "M47.26 68.87 Q49.50 67.75 51.74 68.87 L54.26 70.13 Q56.50 71.25 54.26 72.37 L44.74 77.13 Q42.50 78.25 40.26 77.13 L37.74 75.87 Q35.50 74.75 37.74 73.63 Z";
const LINKS_FLOAT_SILHOUETTE =
  "M44.00 35.34 Q44.00 33.50 45.65 32.68 L66.08 22.46 Q71.00 20.00 75.92 22.46 L86.35 27.68 Q88.00 28.50 88.00 30.34 L88.00 30.66 Q88.00 32.50 86.35 33.32 L65.92 43.54 Q61.00 46.00 56.08 43.54 L45.65 38.32 Q44.00 37.50 44.00 35.66 Z";
const LINKS_FLOAT_TOP =
  "M66.08 22.46 Q71.00 20.00 75.92 22.46 L83.08 26.04 Q88.00 28.50 83.08 30.96 L65.92 39.54 Q61.00 42.00 56.08 39.54 L48.92 35.96 Q44.00 33.50 48.92 31.04 Z";
const LINKS_FLOAT_INNER =
  "M67.87 26.06 Q70.20 24.90 72.53 26.06 L75.87 27.74 Q78.20 28.90 75.87 30.06 L64.13 35.94 Q61.80 37.10 59.47 35.94 L56.13 34.26 Q53.80 33.10 56.13 31.94 Z";

// ---------------------------------------------------------------------------
// 17. Members — isometric seat cluster + docking member badge
// ---------------------------------------------------------------------------

const MEMBERS_TRACKS = [
  "M38.00 56.00 L74.00 54.00",
  "M38.00 56.00 L54.00 73.00",
  "M54.00 73.00 L74.00 54.00",
] as const;
const MEMBERS_SLOT =
  "M71.14 43.93 Q74.00 42.50 76.86 43.93 L94.14 52.57 Q97.00 54.00 94.14 55.43 L76.86 64.07 Q74.00 65.50 71.14 64.07 L53.86 55.43 Q51.00 54.00 53.86 52.57 Z";
const MEMBERS_BACK_LEFT_SILHOUETTE =
  "M16.00 58.02 Q16.00 56.00 17.81 55.09 L35.14 46.43 Q38.00 45.00 40.86 46.43 L58.19 55.09 Q60.00 56.00 60.00 58.02 L60.00 58.38 Q60.00 60.40 58.19 61.31 L40.86 69.97 Q38.00 71.40 35.14 69.97 L17.81 61.31 Q16.00 60.40 16.00 58.38 Z";
const MEMBERS_BACK_LEFT_TOP =
  "M35.14 46.43 Q38.00 45.00 40.86 46.43 L57.14 54.57 Q60.00 56.00 57.14 57.43 L40.86 65.57 Q38.00 67.00 35.14 65.57 L18.86 57.43 Q16.00 56.00 18.86 54.57 Z";
const MEMBERS_FRONT_SILHOUETTE =
  "M32.00 75.02 Q32.00 73.00 33.81 72.09 L51.14 63.43 Q54.00 62.00 56.86 63.43 L74.19 72.09 Q76.00 73.00 76.00 75.02 L76.00 75.38 Q76.00 77.40 74.19 78.31 L56.86 86.97 Q54.00 88.40 51.14 86.97 L33.81 78.31 Q32.00 77.40 32.00 75.38 Z";
const MEMBERS_FRONT_TOP =
  "M51.14 63.43 Q54.00 62.00 56.86 63.43 L73.14 71.57 Q76.00 73.00 73.14 74.43 L56.86 82.57 Q54.00 84.00 51.14 82.57 L34.86 74.43 Q32.00 73.00 34.86 71.57 Z";
const MEMBERS_FLOAT_SILHOUETTE =
  "M50.00 27.02 Q50.00 25.00 51.81 24.09 L70.96 14.52 Q74.00 13.00 77.04 14.52 L96.19 24.09 Q98.00 25.00 98.00 27.02 L98.00 27.38 Q98.00 29.40 96.19 30.31 L77.04 39.88 Q74.00 41.40 70.96 39.88 L51.81 30.31 Q50.00 29.40 50.00 27.38 Z";
const MEMBERS_FLOAT_TOP =
  "M70.96 14.52 Q74.00 13.00 77.04 14.52 L94.96 23.48 Q98.00 25.00 94.96 26.52 L77.04 35.48 Q74.00 37.00 70.96 35.48 L53.04 26.52 Q50.00 25.00 53.04 23.48 Z";
const MEMBERS_SHOULDERS = "M74.00 30.50 L74.00 28.34 Q74.00 26.50 75.84 26.40 L83.00 26.00";

// ---------------------------------------------------------------------------
// 18. Audit — isometric ledger slab + docking timestamped entry
// ---------------------------------------------------------------------------

const AUDIT_BASE_SILHOUETTE =
  "M13.00 68.62 Q13.00 66.50 14.89 65.55 L52.98 46.51 Q57.00 44.50 61.02 46.51 L97.11 64.55 Q99.00 65.50 99.00 67.62 L99.00 67.98 Q99.00 70.10 97.11 71.05 L59.02 90.09 Q55.00 92.10 50.98 90.09 L14.89 72.05 Q13.00 71.10 13.00 68.98 Z";
const AUDIT_BASE_TOP =
  "M52.98 46.51 Q57.00 44.50 61.02 46.51 L94.98 63.49 Q99.00 65.50 94.98 67.51 L59.02 85.49 Q55.00 87.50 50.98 85.49 L17.02 68.51 Q13.00 66.50 17.02 64.49 Z";
const AUDIT_SPINE = "M31.00 65.50 L58.00 79.00";
const AUDIT_LINES = [
  "M43.00 64.50 L62.00 55.00",
  "M51.00 68.50 L68.00 60.00",
  "M59.00 72.50 L73.00 65.50",
] as const;
const AUDIT_FLOAT_SILHOUETTE =
  "M27.00 37.25 Q27.00 35.50 28.56 34.72 L65.78 16.11 Q69.00 14.50 72.22 16.11 L87.44 23.72 Q89.00 24.50 89.00 26.25 L89.00 26.55 Q89.00 28.30 87.44 29.08 L50.22 47.69 Q47.00 49.30 43.78 47.69 L28.56 40.08 Q27.00 39.30 27.00 37.55 Z";
const AUDIT_FLOAT_TOP =
  "M65.78 16.11 Q69.00 14.50 72.22 16.11 L85.78 22.89 Q89.00 24.50 85.78 26.11 L50.22 43.89 Q47.00 45.50 43.78 43.89 L30.22 37.11 Q27.00 35.50 30.22 33.89 Z";
const AUDIT_FLOAT_LINE_1 = "M51.00 31.50 L69.00 22.50";
const AUDIT_FLOAT_LINE_2 = "M56.50 34.25 L68.50 28.25";

// ---------------------------------------------------------------------------
// 19. Tags — isometric beveled label stack + docking tag
// ---------------------------------------------------------------------------

const TAGS_BASE_1_SILHOUETTE =
  "M18.50 75.59 Q18.50 73.75 20.15 72.93 L43.01 61.50 Q46.05 59.98 49.45 60.05 L68.50 60.47 Q71.90 60.55 72.20 63.94 L72.89 71.64 Q73.05 73.47 73.05 75.31 L73.05 75.63 Q73.05 77.47 71.40 78.30 L48.54 89.73 Q45.50 91.25 42.46 89.73 L20.15 78.57 Q18.50 77.75 18.50 75.91 Z";
const TAGS_BASE_1_TOP =
  "M43.01 61.50 Q46.05 59.98 49.45 60.05 L68.50 60.47 Q71.90 60.55 72.20 63.94 L72.75 70.09 Q73.05 73.47 70.01 75.00 L48.54 85.73 Q45.50 87.25 42.46 85.73 L21.54 75.27 Q18.50 73.75 21.54 72.23 Z";
const TAGS_BASE_2_SILHOUETTE =
  "M22.50 63.59 Q22.50 61.75 24.15 60.93 L47.01 49.50 Q50.05 47.98 53.45 48.05 L72.50 48.47 Q75.90 48.55 76.20 51.94 L76.89 59.64 Q77.05 61.48 77.05 63.31 L77.05 63.63 Q77.05 65.47 75.40 66.30 L52.54 77.73 Q49.50 79.25 46.46 77.73 L24.15 66.57 Q22.50 65.75 22.50 63.91 Z";
const TAGS_BASE_2_TOP =
  "M47.01 49.50 Q50.05 47.98 53.45 48.05 L72.50 48.47 Q75.90 48.55 76.20 51.94 L76.75 58.09 Q77.05 61.48 74.01 63.00 L52.54 73.73 Q49.50 75.25 46.46 73.73 L25.54 63.27 Q22.50 61.75 25.54 60.23 Z";
const TAGS_FLOAT_SILHOUETTE =
  "M26.50 34.59 Q26.50 32.75 28.15 31.93 L51.01 20.50 Q54.05 18.98 57.45 19.05 L76.50 19.47 Q79.90 19.55 80.20 22.94 L80.89 30.64 Q81.05 32.48 81.05 34.32 L81.05 34.63 Q81.05 36.48 79.40 37.30 L56.54 48.73 Q53.50 50.25 50.46 48.73 L28.15 37.57 Q26.50 36.75 26.50 34.91 Z";
const TAGS_FLOAT_TOP =
  "M51.01 20.50 Q54.05 18.98 57.45 19.05 L76.50 19.47 Q79.90 19.55 80.20 22.94 L80.75 29.09 Q81.05 32.48 78.01 34.00 L56.54 44.73 Q53.50 46.25 50.46 44.73 L29.54 34.27 Q26.50 32.75 29.54 31.23 Z";
const TAGS_LINE_1 = "M44.50 34.75 L58.50 27.75";
const TAGS_LINE_2 = "M50.50 37.75 L59.50 33.25";

// ---------------------------------------------------------------------------
// 20. Billing — isometric ledger plate + docking billing card
// ---------------------------------------------------------------------------

const BILLING_BASE_SILHOUETTE =
  "M14.00 71.12 Q14.00 69.00 15.89 68.05 L55.98 48.01 Q60.00 46.00 64.02 48.01 L96.11 64.05 Q98.00 65.00 98.00 67.12 L98.00 67.48 Q98.00 69.60 96.11 70.55 L56.02 90.59 Q52.00 92.60 47.98 90.59 L15.89 74.55 Q14.00 73.60 14.00 71.48 Z";
const BILLING_BASE_TOP =
  "M55.98 48.01 Q60.00 46.00 64.02 48.01 L93.98 62.99 Q98.00 65.00 93.98 67.01 L56.02 85.99 Q52.00 88.00 47.98 85.99 L18.02 71.01 Q14.00 69.00 18.02 66.99 Z";
const BILLING_SLOT =
  "M57.32 53.84 Q60.00 52.50 62.68 53.84 L82.32 63.66 Q85.00 65.00 82.32 66.34 L54.68 80.16 Q52.00 81.50 49.32 80.16 L29.68 70.34 Q27.00 69.00 29.68 67.66 Z";
const BILLING_FLOAT_SILHOUETTE =
  "M22.50 35.09 Q22.50 33.25 24.15 32.43 L59.10 14.95 Q62.50 13.25 65.90 14.95 L87.85 25.93 Q89.50 26.75 89.50 28.59 L89.50 28.91 Q89.50 30.75 87.85 31.57 L52.90 49.05 Q49.50 50.75 46.10 49.05 L24.15 38.07 Q22.50 37.25 22.50 35.41 Z";
const BILLING_FLOAT_TOP =
  "M59.10 14.95 Q62.50 13.25 65.90 14.95 L86.10 25.05 Q89.50 26.75 86.10 28.45 L52.90 45.05 Q49.50 46.75 46.10 45.05 L25.90 34.95 Q22.50 33.25 25.90 31.55 Z";
const BILLING_STRIPE = "M32.50 36.25 L68.50 18.25";
const BILLING_LINE_1 = "M48.50 38.25 L62.50 31.25";
const BILLING_LINE_2 = "M67.50 28.75 L73.50 25.75";

/**
 * Animated flat isometric review card with a docking star badge for empty
 * Inbox reviews states.
 */
const emptyReviewsIllustration = <Msg>(h: Html.H<Msg>, options: EmptyIllustrationOptions = {}) =>
  h.svg
    .attr("data-slot", "empty-illustration-reviews")
    .class(cx("h-24 w-[108px] shrink-0 overflow-visible", options.className))
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      viewBox: "0 0 112 100",
    })
    .children(
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          h.path.attrs({
            d: REVIEWS_BASE_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: REVIEWS_BASE_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: REVIEWS_LINE_1,
            stroke: WIRE_FAINT,
            "stroke-width": "1.25",
          }),
          h.path.attrs({
            d: REVIEWS_LINE_2,
            stroke: WIRE_FAINT,
            "stroke-width": "1.25",
          }),
          h.ellipse.attrs({
            cx: "35.00",
            cy: "70.50",
            fill: WIRE_MUTED,
            rx: "2.2",
            ry: "1.3",
          }),
          h.ellipse.attrs({
            cx: "42.00",
            cy: "67.00",
            fill: WIRE_MUTED,
            rx: "2.2",
            ry: "1.3",
          }),
          h.path.attrs({
            d: REVIEWS_DASHED_SLOT,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-dasharray": "2.4 2.6",
            "stroke-width": "1.25",
          }),
        ),
      h.g.class("empty-hover-dock").children(
        h.g
          .class("empty-dock-tilt")
          .attrs({
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
          .children(
            h.path.attrs({
              d: REVIEWS_FLOAT_SILHOUETTE,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: REVIEWS_FLOAT_TOP,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: REVIEWS_STAR,
              fill: "none",
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.3",
            }),
            h.ellipse.class("empty-dock-pulse").attrs({
              cx: "60.00",
              cy: "16.50",
              fill: ACCENT_BRAND,
              rx: "3.4",
              ry: "2.0",
              stroke: SURFACE_FILL,
              "stroke-width": "1.4",
            }),
          ),
      ),
    );

/**
 * Animated flat isometric speech bubbles with a docking reply bubble for empty
 * Inbox direct messages and messaging settings states.
 */
const emptyMessagesIllustration = <Msg>(h: Html.H<Msg>, options: EmptyIllustrationOptions = {}) =>
  h.svg
    .attr("data-slot", "empty-illustration-messages")
    .class(cx("h-24 w-[108px] shrink-0 overflow-visible", options.className))
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      viewBox: "0 0 112 100",
    })
    .children(
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          h.path.attrs({
            d: MESSAGES_BASE_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: MESSAGES_BASE_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: MESSAGES_BASE_LINE_1,
            stroke: WIRE_FAINT,
            "stroke-width": "1.25",
          }),
          h.path.attrs({
            d: MESSAGES_BASE_LINE_2,
            stroke: WIRE_FAINT,
            "stroke-width": "1.25",
          }),
        ),
      h.g.class("empty-hover-dock").children(
        h.g
          .class("empty-dock-tilt")
          .attrs({
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
          .children(
            h.path.attrs({
              d: MESSAGES_FLOAT_SILHOUETTE,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: MESSAGES_FLOAT_TOP,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.ellipse.attrs({
              cx: "51.00",
              cy: "35.00",
              fill: WIRE_MUTED,
              rx: "2.6",
              ry: "1.6",
            }),
            h.ellipse.class("empty-dock-pulse").attrs({
              cx: "59.00",
              cy: "31.00",
              fill: ACCENT_BRAND,
              rx: "3.1",
              ry: "1.9",
            }),
            h.ellipse.attrs({
              cx: "67.00",
              cy: "27.00",
              fill: WIRE_BRIGHT,
              rx: "2.6",
              ry: "1.6",
            }),
          ),
      ),
    );

/**
 * Animated flat isometric index plate with a docking magnifier lens for empty
 * search and filter-miss states.
 */
const emptySearchIllustration = <Msg>(h: Html.H<Msg>, options: EmptyIllustrationOptions = {}) =>
  h.svg
    .attr("data-slot", "empty-illustration-search")
    .class(cx("h-24 w-[108px] shrink-0 overflow-visible", options.className))
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      viewBox: "0 0 112 100",
    })
    .children(
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          h.path.attrs({
            d: SEARCH_BASE_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: SEARCH_BASE_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          ...SEARCH_ROWS.map((d, index) =>
            h.path.key(`row-${String(index)}`).attrs({
              d,
              stroke: WIRE_FAINT,
              "stroke-width": "1.25",
            }),
          ),
          h.ellipse.attrs({
            cx: "58",
            cy: "64",
            fill: SURFACE_FILL,
            rx: "14",
            ry: "7.4",
            stroke: WIRE_MUTED,
            "stroke-dasharray": "2.6 2.8",
            "stroke-width": "1.25",
          }),
        ),
      h.g.class("empty-hover-dock").children(
        h.g
          .class("empty-dock-tilt")
          .attrs({
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
          .children(
            h.path.attrs({
              d: SEARCH_HANDLE,
              stroke: WIRE_BRIGHT,
              "stroke-width": "2.4",
            }),
            h.ellipse.attrs({
              cx: "56",
              cy: "32.4",
              fill: SURFACE_FILL,
              rx: "15.5",
              ry: "8.5",
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.ellipse.attrs({
              cx: "56",
              cy: "29",
              fill: SURFACE_FILL,
              rx: "15.5",
              ry: "8.5",
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.ellipse.attrs({
              cx: "56",
              cy: "29",
              fill: "none",
              rx: "10.5",
              ry: "5.6",
              stroke: WIRE_MUTED,
              "stroke-width": "1.2",
            }),
            h.ellipse.class("empty-dock-pulse").attrs({
              cx: "49.5",
              cy: "26.2",
              fill: ACCENT_BRAND,
              rx: "3.0",
              ry: "1.8",
            }),
          ),
      ),
    );

/**
 * Animated flat isometric automation pipeline with a docking trigger node for
 * empty Queues, Recycling, Follow-ups, Comment Automations, and RSS states.
 */
const emptyAutomationsIllustration = <Msg>(
  h: Html.H<Msg>,
  options: EmptyIllustrationOptions = {},
) =>
  h.svg
    .attr("data-slot", "empty-illustration-automations")
    .class(cx("h-24 w-[108px] shrink-0 overflow-visible", options.className))
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      viewBox: "0 0 112 100",
    })
    .children(
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          h.path.attrs({
            d: AUTO_TRACK,
            stroke: WIRE_FAINT,
            "stroke-width": "1.35",
          }),
          h.path.attrs({
            d: AUTO_BRANCH,
            stroke: WIRE_FAINT,
            "stroke-dasharray": "2.5 2.7",
            "stroke-width": "1.3",
          }),
          h.path.attrs({
            d: AUTO_RIGHT_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: AUTO_RIGHT_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: AUTO_MID_SLOT,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-dasharray": "2.4 2.6",
            "stroke-width": "1.3",
          }),
          h.path.attrs({
            d: AUTO_LEFT_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: AUTO_LEFT_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
        ),
      h.g.class("empty-hover-dock").children(
        h.g
          .class("empty-dock-tilt")
          .attrs({
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
          .children(
            h.path.attrs({
              d: AUTO_FLOAT_SILHOUETTE,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: AUTO_FLOAT_TOP,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: AUTO_GLYPH,
              fill: "none",
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.45",
            }),
            h.ellipse.class("empty-dock-pulse").attrs({
              cx: "56.00",
              cy: "22.50",
              fill: ACCENT_BRAND,
              rx: "3.2",
              ry: "1.9",
              stroke: SURFACE_FILL,
              "stroke-width": "1.4",
            }),
          ),
      ),
    );

/**
 * Animated flat isometric skill deck with a docking sparkle tile for empty
 * AI assistant connections and agent skill states.
 */
const emptyAssistantIllustration = <Msg>(h: Html.H<Msg>, options: EmptyIllustrationOptions = {}) =>
  h.svg
    .attr("data-slot", "empty-illustration-assistant")
    .class(cx("h-24 w-[108px] shrink-0 overflow-visible", options.className))
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      viewBox: "0 0 112 100",
    })
    .children(
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          h.path.attrs({
            d: ASSISTANT_BASE_1_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_FAINT,
            "stroke-width": "1.35",
          }),
          h.path.attrs({
            d: ASSISTANT_BASE_1_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_FAINT,
            "stroke-width": "1.35",
          }),
          h.path.attrs({
            d: ASSISTANT_BASE_2_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: ASSISTANT_BASE_2_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: ASSISTANT_SLOT,
            fill: "none",
            stroke: WIRE_FAINT,
            "stroke-dasharray": "2.4 2.6",
            "stroke-width": "1.2",
          }),
        ),
      h.g.class("empty-hover-dock").children(
        h.g
          .class("empty-dock")
          .attrs({
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
          .children(
            h.path.attrs({
              d: ASSISTANT_FLOAT_SILHOUETTE,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: ASSISTANT_FLOAT_TOP,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: ASSISTANT_SPARKLE,
              fill: "none",
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.35",
            }),
            h.ellipse.class("empty-dock-pulse").attrs({
              cx: "58",
              cy: "29",
              fill: ACCENT_BRAND,
              rx: "2.8",
              ry: "1.7",
            }),
          ),
      ),
    );

/**
 * Animated flat isometric vault base with a docking API key card for empty
 * API keys and security states.
 */
const emptySecurityIllustration = <Msg>(h: Html.H<Msg>, options: EmptyIllustrationOptions = {}) =>
  h.svg
    .attr("data-slot", "empty-illustration-security")
    .class(cx("h-24 w-[108px] shrink-0 overflow-visible", options.className))
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      viewBox: "0 0 112 100",
    })
    .children(
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          h.path.attrs({
            d: SECURITY_BASE_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: SECURITY_BASE_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: SECURITY_INNER,
            fill: "none",
            stroke: WIRE_FAINT,
            "stroke-width": "1.2",
          }),
          h.path.attrs({
            d: SECURITY_SLOT,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-dasharray": "2.4 2.6",
            "stroke-width": "1.25",
          }),
        ),
      h.g.class("empty-hover-dock").children(
        h.g
          .class("empty-dock-tilt")
          .attrs({
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
          .children(
            h.path.attrs({
              d: SECURITY_FLOAT_SILHOUETTE,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: SECURITY_FLOAT_TOP,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.ellipse.class("empty-dock-pulse").attrs({
              cx: "48.00",
              cy: "34.00",
              fill: "none",
              rx: "4.2",
              ry: "2.5",
              stroke: ACCENT_BRAND,
              "stroke-width": "1.55",
            }),
            h.path.attrs({
              d: SECURITY_KEY_STEM,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.45",
            }),
            h.path.attrs({
              d: SECURITY_KEY_TOOTH_1,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.4",
            }),
            h.path.attrs({
              d: SECURITY_KEY_TOOTH_2,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.4",
            }),
          ),
      ),
    );

/**
 * Animated flat isometric endpoint dock with a docking payload packet for
 * empty Webhooks and webhook delivery states.
 */
const emptyWebhooksIllustration = <Msg>(h: Html.H<Msg>, options: EmptyIllustrationOptions = {}) =>
  h.svg
    .attr("data-slot", "empty-illustration-webhooks")
    .class(cx("h-24 w-[108px] shrink-0 overflow-visible", options.className))
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      viewBox: "0 0 112 100",
    })
    .children(
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          h.path.attrs({
            d: WEBHOOKS_TRACK_1,
            stroke: WIRE_FAINT,
            "stroke-dasharray": "2.4 2.6",
            "stroke-width": "1.3",
          }),
          h.path.attrs({
            d: WEBHOOKS_TRACK_2,
            stroke: WIRE_FAINT,
            "stroke-dasharray": "2.4 2.6",
            "stroke-width": "1.3",
          }),
          h.circle.attrs({
            cx: "87.00",
            cy: "51.50",
            fill: WIRE_MUTED,
            r: "1.8",
          }),
          h.circle.attrs({
            cx: "21.00",
            cy: "84.50",
            fill: WIRE_MUTED,
            r: "1.8",
          }),
          h.path.attrs({
            d: WEBHOOKS_BASE_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: WEBHOOKS_BASE_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: WEBHOOKS_SLOT,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-dasharray": "2.4 2.6",
            "stroke-width": "1.25",
          }),
        ),
      h.g.class("empty-hover-dock").children(
        h.g
          .class("empty-dock-tilt")
          .attrs({
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
          .children(
            h.path.attrs({
              d: WEBHOOKS_FLOAT_SILHOUETTE,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: WEBHOOKS_FLOAT_TOP,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: WEBHOOKS_LEFT_ANGLE,
              fill: "none",
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.35",
            }),
            h.path.attrs({
              d: WEBHOOKS_RIGHT_ANGLE,
              fill: "none",
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.35",
            }),
            h.path.class("empty-dock-pulse").attrs({
              d: WEBHOOKS_SIGNAL_ARC,
              stroke: ACCENT_BRAND,
              "stroke-width": "1.6",
            }),
            h.circle.class("empty-dock-pulse").attrs({
              cx: "87.6",
              cy: "33.8",
              fill: ACCENT_BRAND,
              r: "1.7",
            }),
          ),
      ),
    );

/**
 * Animated flat isometric link plinth with a docking capsule for empty Short
 * Links and missing-link states.
 */
const emptyLinksIllustration = <Msg>(h: Html.H<Msg>, options: EmptyIllustrationOptions = {}) =>
  h.svg
    .attr("data-slot", "empty-illustration-links")
    .class(cx("h-24 w-[108px] shrink-0 overflow-visible", options.className))
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      viewBox: "0 0 112 100",
    })
    .children(
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          h.path.attrs({
            d: LINKS_BASE_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: LINKS_BASE_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: LINKS_RIGHT_SLOT,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-dasharray": "2.4 2.6",
            "stroke-width": "1.25",
          }),
          h.path.attrs({
            d: LINKS_LEFT_OUTER,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: LINKS_LEFT_INNER,
            fill: "none",
            stroke: WIRE_FAINT,
            "stroke-width": "1.2",
          }),
        ),
      h.g.class("empty-hover-dock").children(
        h.g
          .class("empty-dock-tilt")
          .attrs({
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
          .children(
            h.path.attrs({
              d: LINKS_FLOAT_SILHOUETTE,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: LINKS_FLOAT_TOP,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: LINKS_FLOAT_INNER,
              fill: "none",
              stroke: WIRE_MUTED,
              "stroke-width": "1.25",
            }),
            h.ellipse.class("empty-dock-pulse").attrs({
              cx: "77.50",
              cy: "25.25",
              fill: ACCENT_BRAND,
              rx: "3.4",
              ry: "2.0",
              stroke: SURFACE_FILL,
              "stroke-width": "1.4",
            }),
          ),
      ),
    );

/**
 * Animated flat isometric seat cluster with a docking member badge for empty
 * Members, Users, and Workspaces states.
 */
const emptyMembersIllustration = <Msg>(h: Html.H<Msg>, options: EmptyIllustrationOptions = {}) =>
  h.svg
    .attr("data-slot", "empty-illustration-members")
    .class(cx("h-24 w-[108px] shrink-0 overflow-visible", options.className))
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      viewBox: "0 0 112 100",
    })
    .children(
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          h.path.attrs({
            d: MEMBERS_TRACKS[0],
            stroke: WIRE_FAINT,
            "stroke-dasharray": "2.4 2.6",
            "stroke-width": "1.3",
          }),
          h.path.attrs({
            d: MEMBERS_TRACKS[1],
            stroke: WIRE_FAINT,
            "stroke-width": "1.3",
          }),
          h.path.attrs({
            d: MEMBERS_TRACKS[2],
            stroke: WIRE_FAINT,
            "stroke-dasharray": "2.4 2.6",
            "stroke-width": "1.3",
          }),
          h.path.attrs({
            d: MEMBERS_SLOT,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-dasharray": "2.5 2.7",
            "stroke-width": "1.3",
          }),
          h.path.attrs({
            d: MEMBERS_BACK_LEFT_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: MEMBERS_BACK_LEFT_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: MEMBERS_FRONT_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: MEMBERS_FRONT_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
        ),
      h.g.class("empty-hover-dock").children(
        h.g
          .class("empty-dock-tilt")
          .attrs({
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
          .children(
            h.path.attrs({
              d: MEMBERS_FLOAT_SILHOUETTE,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: MEMBERS_FLOAT_TOP,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.ellipse.attrs({
              cx: "74.00",
              cy: "22.50",
              fill: "none",
              rx: "2.8",
              ry: "1.7",
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.3",
            }),
            h.path.attrs({
              d: MEMBERS_SHOULDERS,
              fill: "none",
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.3",
            }),
            h.ellipse.class("empty-dock-pulse").attrs({
              cx: "74.00",
              cy: "16.50",
              fill: ACCENT_BRAND,
              rx: "3.2",
              ry: "1.9",
              stroke: SURFACE_FILL,
              "stroke-width": "1.4",
            }),
          ),
      ),
    );

/**
 * Animated flat isometric ledger slab with a docking timestamped entry for
 * empty Audit Log and Legal archive states.
 */
const emptyAuditIllustration = <Msg>(h: Html.H<Msg>, options: EmptyIllustrationOptions = {}) =>
  h.svg
    .attr("data-slot", "empty-illustration-audit")
    .class(cx("h-24 w-[108px] shrink-0 overflow-visible", options.className))
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      viewBox: "0 0 112 100",
    })
    .children(
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          h.path.attrs({
            d: AUDIT_BASE_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: AUDIT_BASE_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: AUDIT_SPINE,
            stroke: WIRE_FAINT,
            "stroke-dasharray": "2.2 2.4",
            "stroke-width": "1.2",
          }),
          ...AUDIT_LINES.map((d, index) =>
            h.path.key(`line-${String(index)}`).attrs({
              d,
              stroke: WIRE_FAINT,
              "stroke-width": "1.25",
            }),
          ),
          h.ellipse.attrs({
            cx: "36.00",
            cy: "68.00",
            fill: WIRE_MUTED,
            rx: "1.8",
            ry: "1.1",
          }),
          h.ellipse.attrs({
            cx: "44.00",
            cy: "72.00",
            fill: WIRE_MUTED,
            rx: "1.8",
            ry: "1.1",
          }),
          h.ellipse.attrs({
            cx: "52.00",
            cy: "76.00",
            fill: WIRE_MUTED,
            rx: "1.8",
            ry: "1.1",
          }),
        ),
      h.g.class("empty-hover-dock").children(
        h.g
          .class("empty-dock")
          .attrs({
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
          .children(
            h.path.attrs({
              d: AUDIT_FLOAT_SILHOUETTE,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: AUDIT_FLOAT_TOP,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: AUDIT_FLOAT_LINE_1,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.35",
            }),
            h.path.attrs({
              d: AUDIT_FLOAT_LINE_2,
              stroke: WIRE_MUTED,
              "stroke-width": "1.25",
            }),
            h.ellipse.class("empty-dock-pulse").attrs({
              cx: "45.50",
              cy: "36.75",
              fill: ACCENT_BRAND,
              rx: "3.4",
              ry: "2.0",
            }),
          ),
      ),
    );

/**
 * Animated flat isometric beveled tag stack with a docking tag for empty Tags
 * states.
 */
const emptyTagsIllustration = <Msg>(h: Html.H<Msg>, options: EmptyIllustrationOptions = {}) =>
  h.svg
    .attr("data-slot", "empty-illustration-tags")
    .class(cx("h-24 w-[108px] shrink-0 overflow-visible", options.className))
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      viewBox: "0 0 112 100",
    })
    .children(
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          h.path.attrs({
            d: TAGS_BASE_1_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_FAINT,
            "stroke-width": "1.35",
          }),
          h.path.attrs({
            d: TAGS_BASE_1_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_FAINT,
            "stroke-width": "1.35",
          }),
          h.path.attrs({
            d: TAGS_BASE_2_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: TAGS_BASE_2_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
        ),
      h.g.class("empty-hover-dock").children(
        h.g
          .class("empty-dock-tilt")
          .attrs({
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
          .children(
            h.path.attrs({
              d: TAGS_FLOAT_SILHOUETTE,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: TAGS_FLOAT_TOP,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: TAGS_LINE_1,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.35",
            }),
            h.path.attrs({
              d: TAGS_LINE_2,
              stroke: WIRE_MUTED,
              "stroke-width": "1.25",
            }),
            h.ellipse.class("empty-dock-pulse").attrs({
              cx: "69.50",
              cy: "24.75",
              fill: ACCENT_BRAND,
              rx: "3.2",
              ry: "1.9",
            }),
          ),
      ),
    );

/**
 * Animated flat isometric ledger plate with a docking billing card for empty
 * Billing, Credit, and Contract states.
 */
const emptyBillingIllustration = <Msg>(h: Html.H<Msg>, options: EmptyIllustrationOptions = {}) =>
  h.svg
    .attr("data-slot", "empty-illustration-billing")
    .class(cx("h-24 w-[108px] shrink-0 overflow-visible", options.className))
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      viewBox: "0 0 112 100",
    })
    .children(
      h.g
        .attrs({
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          h.path.attrs({
            d: BILLING_BASE_SILHOUETTE,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: BILLING_BASE_TOP,
            fill: SURFACE_FILL,
            stroke: WIRE_MUTED,
            "stroke-width": "1.4",
          }),
          h.path.attrs({
            d: BILLING_SLOT,
            fill: "none",
            stroke: WIRE_FAINT,
            "stroke-dasharray": "2.4 2.6",
            "stroke-width": "1.2",
          }),
        ),
      h.g.class("empty-hover-dock").children(
        h.g
          .class("empty-dock")
          .attrs({
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
          .children(
            h.path.attrs({
              d: BILLING_FLOAT_SILHOUETTE,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: BILLING_FLOAT_TOP,
              fill: SURFACE_FILL,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.5",
            }),
            h.path.attrs({
              d: BILLING_STRIPE,
              stroke: WIRE_MUTED,
              "stroke-width": "2.1",
            }),
            h.path.attrs({
              d: BILLING_LINE_1,
              stroke: WIRE_BRIGHT,
              "stroke-width": "1.3",
            }),
            h.path.attrs({
              d: BILLING_LINE_2,
              stroke: WIRE_MUTED,
              "stroke-width": "1.3",
            }),
            h.ellipse.class("empty-dock-pulse").attrs({
              cx: "45.00",
              cy: "39.00",
              fill: ACCENT_BRAND,
              rx: "3.2",
              ry: "1.9",
            }),
          ),
      ),
    );

export {
  emptyAdsIllustration,
  emptyAnalyticsIllustration,
  emptyAssistantIllustration,
  emptyAuditIllustration,
  emptyBillingIllustration,
  emptyBlogsIllustration,
  emptyChannelsIllustration,
  emptyInboxIllustration,
  emptyLinksIllustration,
  emptyMediaIllustration,
  emptyMembersIllustration,
  emptyMessagesIllustration,
  emptyNotificationsIllustration,
  emptyPostsIllustration,
  emptyReviewsIllustration,
  emptySearchIllustration,
  emptySecurityIllustration,
  emptyTagsIllustration,
  emptyWebhooksIllustration,
  emptyAutomationsIllustration,
};
