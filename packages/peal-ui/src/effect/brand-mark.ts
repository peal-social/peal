import { Html } from "effect/ui/html";
import { Globe } from "lucide";
import {
  siBluesky,
  siDevdotto,
  siDiscord,
  siFacebook,
  siGhost,
  siGoogle,
  siHashnode,
  siInstagram,
  siMastodon,
  siPinterest,
  siReddit,
  siShopify,
  siTelegram,
  siThreads,
  siTiktok,
  siWordpress,
  siX,
  siYoutube,
} from "simple-icons";
import type { SimpleIcon } from "simple-icons";
import { icon } from "./icon";

const simpleIconMap = new Map<string, SimpleIcon>([
  ["bluesky", siBluesky],
  ["devto", siDevdotto],
  ["discord", siDiscord],
  ["facebook", siFacebook],
  ["ghost", siGhost],
  ["google", siGoogle],
  ["google_business_profile", siGoogle],
  ["hashnode", siHashnode],
  ["instagram", siInstagram],
  ["mastodon", siMastodon],
  ["pinterest", siPinterest],
  ["reddit", siReddit],
  ["shopify", siShopify],
  ["telegram", siTelegram],
  ["threads", siThreads],
  ["tiktok", siTiktok],
  ["wordpress", siWordpress],
  ["wordpress_com", siWordpress],
  ["x", siX],
  ["youtube", siYoutube],
]);

const monochromeDarkPlatforms = new Set(["devto", "ghost", "threads", "tiktok", "x"]);

const simpleIconFor = (key: string): SimpleIcon | undefined => simpleIconMap.get(key);

const linkedinPath =
  "M34.5,3H5.6C4.2,3,3,4.1,3,5.4v29.1C3,35.9,4.2,37,5.6,37h29C35.9,37,37,35.9,37,34.6V5.4C37,4.1,35.9,3,34.5,3zM13,32H8V16h5V32zM10.5,13.9c-1.9,0-3.4-1.5-3.4-3.4c0-1.9,1.5-3.4,3.4-3.4s3.4,1.5,3.4,3.4C13.9,12.4,12.4,13.9,10.5,13.9zM32,32h-5v-7.9c0-2.4-1-4-2.6-4c-2.3,0-3.4,2.1-3.4,4.6V32h-5V16h5v2.1c0.8-1.4,2.2-2.5,4.7-2.5c4.7,0,6.3,1.7,6.3,5.4V32z";

const slackPaths: readonly string[] = [
  "M84.039,252.769c0,23.127-18.893,42.02-42.02,42.02S0,275.896,0,252.769s18.893-42.02,42.02-42.02h42.02v42.02Z",
  "M105.212,252.769c0-23.127,18.893-42.02,42.02-42.02s42.02,18.893,42.02,42.02v105.212c0,23.127-18.893,42.02-42.02,42.02s-42.02-18.893-42.02-42.02c0,0,0-105.212,0-105.212Z",
  "M147.231,84.039c-23.127,0-42.02-18.893-42.02-42.02S124.104,0,147.231,0s42.02,18.893,42.02,42.02v42.02h-42.02Z",
  "M147.231,105.212c23.127,0,42.02,18.893,42.02,42.02s-18.893,42.02-42.02,42.02H42.02c-23.127,0-42.02-18.893-42.02-42.02s18.893-42.02,42.02-42.02c0,0,105.212,0,105.212,0Z",
  "M315.961,147.231c0-23.127,18.893-42.02,42.02-42.02s42.02,18.893,42.02,42.02-18.893,42.02-42.02,42.02h-42.02v-42.02Z",
  "M294.788,147.231c0,23.127-18.893,42.02-42.02,42.02s-42.02-18.893-42.02-42.02V42.02c0-23.127,18.893-42.02,42.02-42.02s42.02,18.893,42.02,42.02v105.212Z",
  "M252.769,315.961c23.127,0,42.02,18.893,42.02,42.02s-18.893,42.02-42.02,42.02-42.02-18.893-42.02-42.02v-42.02h42.02Z",
  "M252.769,294.788c-23.127,0-42.02-18.893-42.02-42.02s18.893-42.02,42.02-42.02h105.212c23.127,0,42.02,18.893,42.02,42.02s-18.893,42.02-42.02,42.02h-105.212Z",
];

/** Render a platform's authentic brand mark SVG. */
const platformMark = <Msg>(h: Html.H<Msg>, platform: string, sizeClass = "size-4 shrink-0") => {
  const key = platform.toLowerCase().replaceAll("-", "_");

  if (key === "linkedin" || key === "linkedin_profile" || key === "linkedin_page") {
    return h.svg
      .class(sizeClass)
      .attrs({ "aria-hidden": "true", fill: "#0A66C2", viewBox: "0 0 40 40" })
      .children(h.path.attrs({ d: linkedinPath }));
  }

  if (key === "slack") {
    return h.svg
      .class(sizeClass)
      .attrs({
        "aria-hidden": "true",
        fill: "#4A154B",
        viewBox: "0 0 400 400",
      })
      .children(...slackPaths.map((d, i) => h.path.key(String(i)).attrs({ d })));
  }

  const si = simpleIconFor(key);

  if (si !== undefined) {
    const isMonoDark = monochromeDarkPlatforms.has(key);

    return h.svg
      .class(isMonoDark ? Html.classNames(sizeClass, "text-foreground") : sizeClass)
      .attrs({
        "aria-hidden": "true",
        fill: isMonoDark ? "currentColor" : `#${si.hex}`,
        viewBox: "0 0 24 24",
      })
      .children(h.path.attrs({ d: si.path }));
  }

  return icon(h, Globe, Html.classNames(sizeClass, "text-muted-foreground"));
};

export { platformMark };
