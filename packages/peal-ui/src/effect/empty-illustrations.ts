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

export {
  emptyAdsIllustration,
  emptyAnalyticsIllustration,
  emptyBlogsIllustration,
  emptyChannelsIllustration,
  emptyInboxIllustration,
  emptyMediaIllustration,
  emptyNotificationsIllustration,
  emptyPostsIllustration,
};
