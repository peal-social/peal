pub use crate::prelude::*;

/// What a boost as asked would commit at most, and the room the ad account has for it, in the account's currency's minor units. Nothing is reserved.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct BoostQuote {
    /// What the account's own spending cap leaves after its boosts, in minor units; null when it has no cap.
    #[serde(rename = "capRoom")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cap_room: Option<i64>,
    /// The account's monthly ceiling, in minor units.
    #[serde(default)]
    pub ceiling: i64,
    /// The most the boost can cost, in minor units: what is counted against the ceiling.
    #[serde(default)]
    pub commitment: i64,
    /// What the account's other boosts commit in the fullest calendar month the run touches, in minor units.
    #[serde(default)]
    pub committed: i64,
    /// The currency of every amount here, the ad account's: an ISO 4217 code in capitals.
    #[serde(default)]
    pub currency: String,
    /// How many calendar days of the account's time zone the run touches.
    #[serde(default)]
    pub days: i64,
    /// When the run would end, in UTC (ISO 8601).
    #[serde(rename = "endsAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub ends_at: DateTime<FixedOffset>,
    /// How many decimal digits the account's currency has below its unit, as its network counts them: 2 for most currencies, 0 for those without a minor unit. Divide an amount by 10 to this power to show it.
    #[serde(rename = "minorUnitDigits")]
    #[serde(default)]
    #[serde(with = "crate::core::number_serializers")]
    pub minor_unit_digits: f64,
    /// When the run would start, in UTC (ISO 8601): now when the request left it out.
    #[serde(rename = "startsAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub starts_at: DateTime<FixedOffset>,
}

impl BoostQuote {
    pub fn builder() -> BoostQuoteBuilder {
        <BoostQuoteBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct BoostQuoteBuilder {
    cap_room: Option<i64>,
    ceiling: Option<i64>,
    commitment: Option<i64>,
    committed: Option<i64>,
    currency: Option<String>,
    days: Option<i64>,
    ends_at: Option<DateTime<FixedOffset>>,
    minor_unit_digits: Option<f64>,
    starts_at: Option<DateTime<FixedOffset>>,
}

impl BoostQuoteBuilder {
    pub fn cap_room(mut self, value: i64) -> Self {
        self.cap_room = Some(value);
        self
    }

    pub fn ceiling(mut self, value: i64) -> Self {
        self.ceiling = Some(value);
        self
    }

    pub fn commitment(mut self, value: i64) -> Self {
        self.commitment = Some(value);
        self
    }

    pub fn committed(mut self, value: i64) -> Self {
        self.committed = Some(value);
        self
    }

    pub fn currency(mut self, value: impl Into<String>) -> Self {
        self.currency = Some(value.into());
        self
    }

    pub fn days(mut self, value: i64) -> Self {
        self.days = Some(value);
        self
    }

    pub fn ends_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.ends_at = Some(value);
        self
    }

    pub fn minor_unit_digits(mut self, value: f64) -> Self {
        self.minor_unit_digits = Some(value);
        self
    }

    pub fn starts_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.starts_at = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`BoostQuote`].
    /// This method will fail if any of the following fields are not set:
    /// - [`ceiling`](BoostQuoteBuilder::ceiling)
    /// - [`commitment`](BoostQuoteBuilder::commitment)
    /// - [`committed`](BoostQuoteBuilder::committed)
    /// - [`currency`](BoostQuoteBuilder::currency)
    /// - [`days`](BoostQuoteBuilder::days)
    /// - [`ends_at`](BoostQuoteBuilder::ends_at)
    /// - [`minor_unit_digits`](BoostQuoteBuilder::minor_unit_digits)
    /// - [`starts_at`](BoostQuoteBuilder::starts_at)
    pub fn build(self) -> Result<BoostQuote, BuildError> {
        Ok(BoostQuote {
            cap_room: self.cap_room,
            ceiling: self
                .ceiling
                .ok_or_else(|| BuildError::missing_field("ceiling"))?,
            commitment: self
                .commitment
                .ok_or_else(|| BuildError::missing_field("commitment"))?,
            committed: self
                .committed
                .ok_or_else(|| BuildError::missing_field("committed"))?,
            currency: self
                .currency
                .ok_or_else(|| BuildError::missing_field("currency"))?,
            days: self.days.ok_or_else(|| BuildError::missing_field("days"))?,
            ends_at: self
                .ends_at
                .ok_or_else(|| BuildError::missing_field("ends_at"))?,
            minor_unit_digits: self
                .minor_unit_digits
                .ok_or_else(|| BuildError::missing_field("minor_unit_digits"))?,
            starts_at: self
                .starts_at
                .ok_or_else(|| BuildError::missing_field("starts_at"))?,
        })
    }
}
