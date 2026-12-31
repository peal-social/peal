/** Peal's registered identity and hosting providers, shown on every legal page. */
export const legalEntity = {
  activityCode: "58.29C",
  activityLabel: "application software publishing",
  director: "Maxime Bourmaud",
  directorRole: "President of Peal",
  email: "hello@peal.social",
  legalEmail: "legal@peal.social",
  legalForm: "French simplified joint-stock company with a single shareholder",
  legalFormFrench: "société par actions simplifiée unipersonnelle, SASU",
  name: "Peal",
  phone: "+33 7 66 90 46 73",
  phoneHref: "tel:+33766904673",
  privacyEmail: "privacy@peal.social",
  registeredOffice: "15 rue Paul Verlaine, 85710 La Garnache, France",
  registry: "La Roche-sur-Yon",
  shareCapital: "€1,000",
  siren: "133 102 822",
  siret: "133 102 822 00011",
  vatNumber: "FR24 133 102 822",
} as const;

export const consumerMediator = {
  address: "222 chemin de la Bergerie, 01800 Saint-Jean-de-Niost, France",
  email: "mediation@sasmediationsolution-conso.fr",
  membership: "MS/26/F10D6096",
  name: "SAS Médiation Solution",
  url: "https://www.sasmediationsolution-conso.fr",
} as const;

export const hostingProviders = {
  cloudflare: {
    address: "101 Townsend Street, San Francisco, CA 94107, United States",
    name: "Cloudflare, Inc.",
    phone: "+1 650 319 8930",
  },
  hetzner: {
    address: "Industriestr. 25, 91710 Gunzenhausen, Germany",
    name: "Hetzner Online GmbH",
    phone: "+49 9831 505-0",
  },
  planetscale: {
    address:
      "535 Mission Street, 14th Floor, San Francisco, CA 94105, United States",
    name: "PlanetScale, Inc.",
    phone: "+1 408 214 1997",
  },
} as const;
