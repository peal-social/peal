import type { ProductId } from "./products.ts";

export interface Testimonial {
  readonly company: string;
  readonly name: string;
  /** Path to a photo in `public/images/customers`. */
  readonly photo: string;
  /** The product they talk about. */
  readonly product: ProductId;
  /** Their words, exactly as they approved them. */
  readonly quote: string;
  readonly role: string;
}

/**
 * Real customers who agreed in writing to be quoted. The home page hides the whole section while
 * this list is empty. The first entry gets the large spot. To see the design with placeholder
 * people, run the site and open `/dev/testimonials`.
 */
export const testimonials: readonly Testimonial[] = [];
