/**
 * Northstar Coffee, the made-up company in Peal's product demos. The people don't exist: their
 * photos were generated. Never show them to visitors
 * next to a quote, a review, or a customer story.
 */
export const northstarPeople = {
  anika: { name: "Anika Rao", photo: "/images/northstar/anika.webp" },
  june: { name: "June Park", photo: "/images/northstar/june.webp" },
  marcus: { name: "Marcus Bell", photo: "/images/northstar/marcus.webp" },
  rosa: { name: "Rosa Vidal", photo: "/images/northstar/rosa.webp" },
  sami: { name: "Sami Haddad", photo: "/images/northstar/sami.webp" },
  theo: { name: "Theo Walsh", photo: "/images/northstar/theo.webp" },
} as const;

export type NorthstarPerson = keyof typeof northstarPeople;

export const northstarPhotos = {
  bag: "/images/northstar/bag.webp",
  pourOver: "/images/northstar/pour-over.webp",
  roastery: "/images/northstar/roastery.webp",
  window: "/images/northstar/window.webp",
} as const;
