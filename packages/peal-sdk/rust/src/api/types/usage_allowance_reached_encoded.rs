pub use crate::prelude::*;

/// The workspace's billing account used the `allowed` units of `meter` it may use this calendar month (UTC), and used `used`: nothing was counted, nor done. `reason` says the way out: `paymentMethodRequired`, an owner or an admin adds a payment method on the billing page (`billingUrl`), after which what passes the allowance is billed at the rate card's price (the writing assistant on the server's models needs one from the first request); `ceilingReached`, they raise the account's monthly ceiling there; `spendCapReached`, no invoice of the account was paid yet, and what its meters billed since its subscription began would pass the cap until one is, whatever the ceilings: it lifts once the first invoice is paid; `planAllowance`, the workspace's legacy plan includes no more, and moving to per-account pricing there bills what passes it; `paymentFailed`, the subscription's last payment failed: once it goes through (the payment method is updated in the billing page's portal), what passes the allowance is billed again; `notEnabled`, the meter is off for the account. Otherwise it waits for `resetsAt`, the first of next month. Reading, analytics and publishing go on.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct UsageAllowanceReachedEncoded {
    /// The kind of object, always `UsageAllowanceReached`.
    #[serde(rename = "_tag")]
    pub tag: UsageAllowanceReachedEncodedTag,
    /// The error's stable name for programs, in snake case (`post_not_found`). It never changes once published; `_tag` names the same error for clients generated from this contract.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    /// One or two sentences in English for the person reading a log or a terminal. The wording may change, so never parse it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    /// The id of the request, as its `X-Request-Id` header gives it. Quote it when asking for help.
    #[serde(rename = "requestId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    /// How many units of the meter the account may use this month.
    #[serde(default)]
    pub allowed: i64,
    /// The billing page of the workspace that bills the account, where an owner or an admin adds a payment method or raises a ceiling.
    #[serde(rename = "billingUrl")]
    #[serde(default)]
    pub billing_url: String,
    /// The meter that refused.
    pub meter: Meter,
    /// Why the meter refused, which says the way out.
    pub reason: AllowanceReason,
    /// When the meter counts from zero again: the first of next month, at 00:00 UTC (ISO 8601).
    #[serde(rename = "resetsAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub resets_at: DateTime<FixedOffset>,
    /// How many units of the meter the account used this month.
    #[serde(default)]
    pub used: i64,
}

impl UsageAllowanceReachedEncoded {
    pub fn builder() -> UsageAllowanceReachedEncodedBuilder {
        <UsageAllowanceReachedEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct UsageAllowanceReachedEncodedBuilder {
    tag: Option<UsageAllowanceReachedEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    allowed: Option<i64>,
    billing_url: Option<String>,
    meter: Option<Meter>,
    reason: Option<AllowanceReason>,
    resets_at: Option<DateTime<FixedOffset>>,
    used: Option<i64>,
}

impl UsageAllowanceReachedEncodedBuilder {
    pub fn tag(mut self, value: UsageAllowanceReachedEncodedTag) -> Self {
        self.tag = Some(value);
        self
    }

    pub fn code(mut self, value: impl Into<String>) -> Self {
        self.code = Some(value.into());
        self
    }

    pub fn message(mut self, value: impl Into<String>) -> Self {
        self.message = Some(value.into());
        self
    }

    pub fn request_id(mut self, value: impl Into<String>) -> Self {
        self.request_id = Some(value.into());
        self
    }

    pub fn allowed(mut self, value: i64) -> Self {
        self.allowed = Some(value);
        self
    }

    pub fn billing_url(mut self, value: impl Into<String>) -> Self {
        self.billing_url = Some(value.into());
        self
    }

    pub fn meter(mut self, value: Meter) -> Self {
        self.meter = Some(value);
        self
    }

    pub fn reason(mut self, value: AllowanceReason) -> Self {
        self.reason = Some(value);
        self
    }

    pub fn resets_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.resets_at = Some(value);
        self
    }

    pub fn used(mut self, value: i64) -> Self {
        self.used = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`UsageAllowanceReachedEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](UsageAllowanceReachedEncodedBuilder::tag)
    /// - [`allowed`](UsageAllowanceReachedEncodedBuilder::allowed)
    /// - [`billing_url`](UsageAllowanceReachedEncodedBuilder::billing_url)
    /// - [`meter`](UsageAllowanceReachedEncodedBuilder::meter)
    /// - [`reason`](UsageAllowanceReachedEncodedBuilder::reason)
    /// - [`resets_at`](UsageAllowanceReachedEncodedBuilder::resets_at)
    /// - [`used`](UsageAllowanceReachedEncodedBuilder::used)
    pub fn build(self) -> Result<UsageAllowanceReachedEncoded, BuildError> {
        Ok(UsageAllowanceReachedEncoded {
            tag: self.tag.ok_or_else(|| BuildError::missing_field("tag"))?,
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            allowed: self
                .allowed
                .ok_or_else(|| BuildError::missing_field("allowed"))?,
            billing_url: self
                .billing_url
                .ok_or_else(|| BuildError::missing_field("billing_url"))?,
            meter: self
                .meter
                .ok_or_else(|| BuildError::missing_field("meter"))?,
            reason: self
                .reason
                .ok_or_else(|| BuildError::missing_field("reason"))?,
            resets_at: self
                .resets_at
                .ok_or_else(|| BuildError::missing_field("resets_at"))?,
            used: self.used.ok_or_else(|| BuildError::missing_field("used"))?,
        })
    }
}
