pub use crate::prelude::*;

/// X's API, which X bills per call and Peal passes through at X's rates.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct RateCardX {
    /// What a billing account spends on X a month unless it changes it, in cents.
    #[serde(rename = "defaultCeiling")]
    #[serde(default)]
    pub default_ceiling: i64,
    /// X's published pay-per-use rates, in thousandths of a dollar.
    #[serde(default)]
    pub rates: RateCardXRates,
    /// The UTC day the rates were read on X's developer pricing page, which carries no date of its own, as `2026-11-20`.
    #[serde(rename = "ratesReadOn")]
    #[serde(default)]
    pub rates_read_on: NaiveDate,
}

impl RateCardX {
    pub fn builder() -> RateCardXBuilder {
        <RateCardXBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct RateCardXBuilder {
    default_ceiling: Option<i64>,
    rates: Option<RateCardXRates>,
    rates_read_on: Option<NaiveDate>,
}

impl RateCardXBuilder {
    pub fn default_ceiling(mut self, value: i64) -> Self {
        self.default_ceiling = Some(value);
        self
    }

    pub fn rates(mut self, value: RateCardXRates) -> Self {
        self.rates = Some(value);
        self
    }

    pub fn rates_read_on(mut self, value: NaiveDate) -> Self {
        self.rates_read_on = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`RateCardX`].
    /// This method will fail if any of the following fields are not set:
    /// - [`default_ceiling`](RateCardXBuilder::default_ceiling)
    /// - [`rates`](RateCardXBuilder::rates)
    /// - [`rates_read_on`](RateCardXBuilder::rates_read_on)
    pub fn build(self) -> Result<RateCardX, BuildError> {
        Ok(RateCardX {
            default_ceiling: self
                .default_ceiling
                .ok_or_else(|| BuildError::missing_field("default_ceiling"))?,
            rates: self
                .rates
                .ok_or_else(|| BuildError::missing_field("rates"))?,
            rates_read_on: self
                .rates_read_on
                .ok_or_else(|| BuildError::missing_field("rates_read_on"))?,
        })
    }
}
