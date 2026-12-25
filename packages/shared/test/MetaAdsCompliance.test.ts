import { describe, expect, test } from "bun:test";
import {
  hasInvalidMetaSpecialAdCategories,
  missingMetaEuDsaDisclosure,
  normalizeMetaSpecialAdCategory,
  pickMetaAdCompliance,
  requiresMetaEuDsa,
  validateMetaAdCompliance,
} from "../src/Ads.ts";

describe("Meta Ads Special Ad Categories & EU DSA shared validators", () => {
  test("normalizeMetaSpecialAdCategory maps legacy CREDIT and trims/uppercases categories", () => {
    expect(normalizeMetaSpecialAdCategory("CREDIT")).toBe("FINANCIAL_PRODUCTS_SERVICES");
    expect(normalizeMetaSpecialAdCategory(" credit ")).toBe("FINANCIAL_PRODUCTS_SERVICES");
    expect(normalizeMetaSpecialAdCategory("housing")).toBe("HOUSING");
    expect(normalizeMetaSpecialAdCategory("NONE")).toBe("NONE");
  });

  test("requiresMetaEuDsa detects EU/EEA/associated territories and ignores undefined or non-EU", () => {
    expect(requiresMetaEuDsa(undefined)).toBe(false);
    expect(requiresMetaEuDsa([])).toBe(false);
    expect(requiresMetaEuDsa(["US", "CA", "GB"])).toBe(false);
    expect(requiresMetaEuDsa(["FR"])).toBe(true);
    expect(requiresMetaEuDsa(["US", "NO"])).toBe(true);
    expect(requiresMetaEuDsa(["de"])).toBe(true);
  });

  test("pickMetaAdCompliance keeps only defined compliance keys", () => {
    expect(pickMetaAdCompliance({})).toEqual({});
    expect(pickMetaAdCompliance({ dsaBeneficiary: "Northstar SAS" })).toEqual({
      dsaBeneficiary: "Northstar SAS",
    });
    expect(pickMetaAdCompliance({ dsaPayor: "Northstar Holdings" })).toEqual({
      dsaPayor: "Northstar Holdings",
    });
    expect(pickMetaAdCompliance({ specialAdCategories: ["HOUSING"] })).toEqual({
      specialAdCategories: ["HOUSING"],
    });
    expect(pickMetaAdCompliance({ targetCountries: ["FR"] })).toEqual({
      targetCountries: ["FR"],
    });
    expect(
      pickMetaAdCompliance({
        dsaBeneficiary: "Northstar SAS",
        dsaPayor: "Northstar Holdings",
        specialAdCategories: ["EMPLOYMENT"],
        targetCountries: ["FR", "DE"],
      }),
    ).toEqual({
      dsaBeneficiary: "Northstar SAS",
      dsaPayor: "Northstar Holdings",
      specialAdCategories: ["EMPLOYMENT"],
      targetCountries: ["FR", "DE"],
    });
  });

  test("hasInvalidMetaSpecialAdCategories validates Meta categories and ignores other networks", () => {
    expect(
      hasInvalidMetaSpecialAdCategories({ network: "google", specialAdCategories: ["BOGUS"] }),
    ).toBe(false);
    expect(hasInvalidMetaSpecialAdCategories({ network: "meta" })).toBe(false);
    expect(hasInvalidMetaSpecialAdCategories({ network: "meta", specialAdCategories: [] })).toBe(
      false,
    );
    expect(
      hasInvalidMetaSpecialAdCategories({ network: "meta", specialAdCategories: ["NONE"] }),
    ).toBe(false);
    expect(
      hasInvalidMetaSpecialAdCategories({ network: "meta", specialAdCategories: ["HOUSING"] }),
    ).toBe(false);
    expect(
      hasInvalidMetaSpecialAdCategories({
        network: "meta",
        specialAdCategories: ["HOUSING", "EMPLOYMENT"],
      }),
    ).toBe(false);
    expect(
      hasInvalidMetaSpecialAdCategories({ network: "meta", specialAdCategories: ["CREDIT"] }),
    ).toBe(false);
    expect(
      hasInvalidMetaSpecialAdCategories({
        network: "meta",
        specialAdCategories: ["HOUSING", "NONE"],
      }),
    ).toBe(true);
    expect(
      hasInvalidMetaSpecialAdCategories({ network: "meta", specialAdCategories: ["UNKNOWN"] }),
    ).toBe(true);
  });

  test("missingMetaEuDsaDisclosure requires both trimmed beneficiary and payor for Meta EU/EEA targeting", () => {
    expect(missingMetaEuDsaDisclosure({ network: "google", targetCountries: ["FR"] })).toBe(false);
    expect(missingMetaEuDsaDisclosure({ network: "meta" })).toBe(false);
    expect(missingMetaEuDsaDisclosure({ network: "meta", targetCountries: ["US"] })).toBe(false);
    expect(missingMetaEuDsaDisclosure({ network: "meta", targetCountries: ["FR"] })).toBe(true);
    expect(
      missingMetaEuDsaDisclosure({
        dsaBeneficiary: "Northstar SAS",
        network: "meta",
        targetCountries: ["FR"],
      }),
    ).toBe(true);
    expect(
      missingMetaEuDsaDisclosure({
        dsaPayor: "Northstar Holdings",
        network: "meta",
        targetCountries: ["FR"],
      }),
    ).toBe(true);
    expect(
      missingMetaEuDsaDisclosure({
        dsaBeneficiary: "   ",
        dsaPayor: "Northstar Holdings",
        network: "meta",
        targetCountries: ["FR"],
      }),
    ).toBe(true);
    expect(
      missingMetaEuDsaDisclosure({
        dsaBeneficiary: "Northstar SAS",
        dsaPayor: "   ",
        network: "meta",
        targetCountries: ["FR"],
      }),
    ).toBe(true);
    expect(
      missingMetaEuDsaDisclosure({
        dsaBeneficiary: "Northstar SAS",
        dsaPayor: "Northstar Holdings",
        network: "meta",
        targetCountries: ["FR"],
      }),
    ).toBe(false);
  });

  test("validateMetaAdCompliance returns null for compliant inputs and clear messages for invalid ones", () => {
    expect(validateMetaAdCompliance({ network: "tiktok", targetCountries: ["FR"] })).toBeNull();
    expect(validateMetaAdCompliance({ network: "meta" })).toBeNull();
    expect(
      validateMetaAdCompliance({
        dsaBeneficiary: "Northstar SAS",
        dsaPayor: "Northstar Holdings",
        network: "meta",
        specialAdCategories: ["HOUSING"],
        targetCountries: ["FR", "DE"],
      }),
    ).toBeNull();
    expect(
      validateMetaAdCompliance({ network: "meta", specialAdCategories: ["INVALID"] }),
    ).toContain("Unsupported Meta Special Ad Category");
    expect(
      validateMetaAdCompliance({ network: "meta", specialAdCategories: ["HOUSING", "NONE"] }),
    ).toContain("cannot be combined");
    expect(validateMetaAdCompliance({ network: "meta", targetCountries: [] })).toContain(
      "at least one",
    );
    expect(validateMetaAdCompliance({ network: "meta", targetCountries: ["FRA"] })).toContain(
      "Invalid ISO 3166-1 alpha-2",
    );
    expect(validateMetaAdCompliance({ dsaBeneficiary: "   ", network: "meta" })).toContain(
      "dsaBeneficiary must be a non-empty string",
    );
    expect(validateMetaAdCompliance({ dsaPayor: "   ", network: "meta" })).toContain(
      "dsaPayor must be a non-empty string",
    );
    expect(validateMetaAdCompliance({ network: "meta", targetCountries: ["FR"] })).toContain(
      "EU Digital Services Act",
    );
  });
});
