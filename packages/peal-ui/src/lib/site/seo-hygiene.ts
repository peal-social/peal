import { createHash } from "node:crypto";

// Pure SEO, AI crawlability, and public-repo content-hygiene checks used by
// CI guardrail tests across peal-site, peal-blog, and peal-docs.

export const requiredAiBots: readonly string[] = [
  "OAI-SearchBot",
  "ChatGPT-User",
  "Claude-SearchBot",
  "Claude-User",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
];

export const requiredContentSignal = "Content-Signal: search=yes, ai-train=yes, ai-input=yes";

/**
 * Validate a robots.txt file: every required search & user-triggered AI bot
 * must have an explicit Allow block (never Disallow: /), Content-Signal must
 * be present, and every expected Sitemap URL must be declared.
 */
export const robotsTxtIssues = (
  content: string,
  expectedSitemaps: readonly string[],
): readonly string[] => {
  const issues: string[] = [];

  if (!content.includes(requiredContentSignal)) {
    issues.push(`Missing required directive: ${requiredContentSignal}`);
  }

  for (const sitemap of expectedSitemaps) {
    if (!content.includes(`Sitemap: ${sitemap}`)) {
      issues.push(`Missing Sitemap directive: ${sitemap}`);
    }
  }

  const lines = content.split(/\r?\n/u).map((line) => line.trim());

  for (const bot of requiredAiBots) {
    const startIndex = lines.findIndex(
      (line) => line.toLowerCase() === `user-agent: ${bot.toLowerCase()}`,
    );

    if (startIndex === -1) {
      issues.push(`Missing User-agent rule for ${bot}`);
      continue;
    }

    let allowed = false;
    let blockedRoot = false;

    for (let idx = startIndex + 1; idx < lines.length; idx += 1) {
      const line = lines[idx] ?? "";

      if (line.toLowerCase().startsWith("user-agent:")) {
        break;
      }

      if (line === "Allow: /") {
        allowed = true;
      }

      if (line === "Disallow: /") {
        blockedRoot = true;
      }
    }

    if (!allowed || blockedRoot) {
      issues.push(`AI bot ${bot} must allow / and never disallow /`);
    }
  }

  return issues;
};

// SHA-256 digests of normalized lowercase third-party product identifiers
// prohibited in public repository files per AGENTS.md.
const blockedTokenDigests = new Set<string>([
  "099948114d53954fa80929ec8baca524b26f5c5841c2ff35ee7ed301e90090b3",
  "09e5066c74c7665e86ee44f33a69dfedd15de1c821cf22a31d101226202f330d",
  "09f3844b3e4358527e4c83486853c4d833a81f5cbaaffe95075dee7a5742772d",
  "0b057991dae6006f64b7e519cd4017f90b677ef3f7cdd90e9247f57d66b3f282",
  "0eb27f0e44a260ab7cd1a020907eed24bcab3eef45a82987232a6d406638edf9",
  "145d3b44ddf39497b514cde67a24b4b0ae3c0a4c4b4777c65b3c917cfa71a899",
  "18356f2ba555c78df8c339d49dcd91cbf1e46ad22ea5093b1d4f8dc777dc4b8a",
  "1a9656a40206b8def0bad34ad8da16a248f13117721612711ddaadca791a5983",
  "1ed6f09e11e9cf73eb4dd8dc22dba0409f3251dc6c3064f4a6a7cf17d305c25f",
  "32f2ddec15bcdab3ef2161b737262c678c13e0044013dae62f89b79dccdc8115",
  "35425a06f81d3539666c058759e7fd1ef15f401bed00eebb899a1c23633cdad4",
  "3654437bb709e566867bb52a8b9289272851e741389edb50a92224babf614a7f",
  "3c99a66ac7f21e1dd9f605eafe01aa102ab7f01992485d86e049606a4f999a43",
  "3d36ac3f3d6f241b933600a30893e1e26e995601cec73703c70b3f5f046a78df",
  "42e6192aa2bb9564ec8c6d306ac8586ae4c0d2320c98d5dbf3f81026d3eac0ad",
  "453d89fdfced784207095cdd3bef0129438f4a36c69e54bf899fcb35965c2a42",
  "4ec8b0dd356098dd1bd5f8eeed425f7abf573a6bfcc9a99dd1acf67db6288839",
  "52e6181b9422dcf35c4a13923b11444ab549cf8319725cc54b48e2993ffc4cdc",
  "562a49f8ce85272bae7b6dbacb95f5d8a5e7ec90725498374a4e820831573228",
  "593d7e2c5570cc799edd0fb5c7c7e1eca016523eda226a0803365b98127c87ca",
  "645ac5e69146d2a2d331af851351c458459d327cfa99bdbacc01500a60658f08",
  "691351fd94f25a4915187a48e649503c1c732ca16357bfa53c64a518244a32bf",
  "6d1381a759db7fb71be87ca68e76a99cd91ccbf3077f2e8361ddf3b16f07694e",
  "6e15c2e9bc23ebaf95d1accdc796dca572ba9aaf25d072f2df6784a3c26e0f8b",
  "6efd03c45b422b10a4b9e6b34b550345b24b96f1560254e81afdfb976b17df2a",
  "7f909b6b8f9ca6cd7a593574d01578981c6ed32a21493730cf013d5a5cfe6334",
  "867714c871ab0b4266bce181f0cd1e4b4395431e7692c608de33f3852654c017",
  "8f74ecab43053394f9c79c1156ee317962536c23555762745fc49f1f010e98d9",
  "90c82ef3d744d6632ad4ebf4f5dae92a6fa59cc2f39b8def541da52a0875f12b",
  "a1c7db71e6f6acc5ab9c8845906f1931b253c9f243cd671e89a0fd1217c0cffa",
  "a2b128748a5ed459c5949b8c51a1ffc200a1f77e72b8bc1a23ee854a4c179a29",
  "b4bf032f4f3b652b6ff020a8c61e1652bfe6ff18e153b36c485662dbb958a781",
  "b570375f56b526e869a287eebfdf84a16fd136a64a01a327be1c57bd8eefcef4",
  "b6c2a227cf6fa4a83379b8db9779cb9feca3d6cf5daf0ca9bde6125a6d92c75c",
  "bb56ce64d6ccc4a63259f8e7aba6351fd11e8657241180054efffd3e771c2939",
  "bb7d222bbb3288c7b065ff236e9805c7836b1853d25c2cc92f0616c5bd914c58",
  "d2d7bd01e786d8f4177523c4827668ec722fe1740f8b907ffa989daf96702871",
  "d52b012ff3cd159fb0651ca27b2c2ce633c018717bb9f027e4eb509e44ba6ed2",
  "d6cacc734e8311f49e4fd5a562d412e7220cd788168a79bc00460bee19967a96",
  "d86bd40e281a8ee783c118d63b9bd3eaee1b08120e2507bbaf30fabe980401bc",
  "d8b396c9cc79cbe450e6be1869a08f8c7bef4382fdf65493e96140f3b7f82be0",
  "e5b9cb864d2243b76c128f9f269cbfde2a307f7f30448c66c53d97257af56ab5",
  "e63da6f93be1070dff9d48aedf1d6121911e2a79feb6473ee56cb7dbdea064ba",
  "e78c024b191e29603ad54d0aeb05663a83bb5c68c63a40f6307f5346f7586ea3",
  "ed69a4ac0cc4c2ef80296c1096e5ad95d95848ddcb939ab0ad0e54d9f61b6a69",
  "edf8cbbecc3f0c1bbd843726efb5be1536737e79866f11c4b91f638a69779005",
  "ee5dc5713f6b4b24b3930163de3bbcdb2745c52d788fffa95364b16d14696832",
  "f4c8359a7c32b68b6d055cea2fa76705a90e8145cd78eb74437972d474a9d9fd",
  "f96e5f0418ad95095875dbf4b73b32369cc2c9238b6bd09f15497042d110057a",
  "fc040a1d63a8ee913a407ad4c94469f93e768aa88b3189f9b5b6848da52109c2",
]);

const digestOf = (token: string): string =>
  createHash("sha256").update(token, "utf-8").digest("hex");

/** Return true if `text` contains any prohibited third-party product token. */
export const hasProhibitedBrandToken = (text: string): boolean => {
  const words = text.toLowerCase().match(/[a-z0-9]+(?:\.[a-z]+)?/gu) ?? [];

  for (let idx = 0; idx < words.length; idx += 1) {
    const current = words[idx] ?? "";

    if (blockedTokenDigests.has(digestOf(current))) {
      return true;
    }

    const next = words[idx + 1];

    if (next !== undefined && blockedTokenDigests.has(digestOf(`${current} ${next}`))) {
      return true;
    }
  }

  return false;
};
