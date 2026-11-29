pub use crate::prelude::*;

/// The subscription that buys the workspace its plan.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct BillingSubscription {
    /// Whether the subscription ends when the period paid for does.
    #[serde(rename = "cancelAtPeriodEnd")]
    #[serde(default)]
    pub cancel_at_period_end: bool,
    /// When the period paid for ends, in UTC (ISO 8601): the next payment, or the end.
    #[serde(rename = "currentPeriodEnd")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub current_period_end: Option<DateTime<FixedOffset>>,
    /// When the subscription ends once it is set to end, in UTC (ISO 8601): with the period paid for, or on the later day its cancellation asked for. Null while it renews.
    #[serde(rename = "endsAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub ends_at: Option<DateTime<FixedOffset>>,
    /// How often it is paid for.
    pub interval: BillingInterval,
    /// The plan it buys.
    pub plan: PaidPlan,
    /// When the contract started, in UTC (ISO 8601): the trial's first day for a trial.
    #[serde(rename = "startedAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub started_at: Option<DateTime<FixedOffset>>,
    /// Where it stands.
    pub status: SubscriptionStatus,
    /// When its trial ends, in UTC (ISO 8601), for a subscription that started with one. Null otherwise.
    #[serde(rename = "trialEnd")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub trial_end: Option<DateTime<FixedOffset>>,
}

impl BillingSubscription {
    pub fn builder() -> BillingSubscriptionBuilder {
        <BillingSubscriptionBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct BillingSubscriptionBuilder {
    cancel_at_period_end: Option<bool>,
    current_period_end: Option<DateTime<FixedOffset>>,
    ends_at: Option<DateTime<FixedOffset>>,
    interval: Option<BillingInterval>,
    plan: Option<PaidPlan>,
    started_at: Option<DateTime<FixedOffset>>,
    status: Option<SubscriptionStatus>,
    trial_end: Option<DateTime<FixedOffset>>,
}

impl BillingSubscriptionBuilder {
    pub fn cancel_at_period_end(mut self, value: bool) -> Self {
        self.cancel_at_period_end = Some(value);
        self
    }

    pub fn current_period_end(mut self, value: DateTime<FixedOffset>) -> Self {
        self.current_period_end = Some(value);
        self
    }

    pub fn ends_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.ends_at = Some(value);
        self
    }

    pub fn interval(mut self, value: BillingInterval) -> Self {
        self.interval = Some(value);
        self
    }

    pub fn plan(mut self, value: PaidPlan) -> Self {
        self.plan = Some(value);
        self
    }

    pub fn started_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.started_at = Some(value);
        self
    }

    pub fn status(mut self, value: SubscriptionStatus) -> Self {
        self.status = Some(value);
        self
    }

    pub fn trial_end(mut self, value: DateTime<FixedOffset>) -> Self {
        self.trial_end = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`BillingSubscription`].
    /// This method will fail if any of the following fields are not set:
    /// - [`cancel_at_period_end`](BillingSubscriptionBuilder::cancel_at_period_end)
    /// - [`interval`](BillingSubscriptionBuilder::interval)
    /// - [`plan`](BillingSubscriptionBuilder::plan)
    /// - [`status`](BillingSubscriptionBuilder::status)
    pub fn build(self) -> Result<BillingSubscription, BuildError> {
        Ok(BillingSubscription {
            cancel_at_period_end: self
                .cancel_at_period_end
                .ok_or_else(|| BuildError::missing_field("cancel_at_period_end"))?,
            current_period_end: self.current_period_end,
            ends_at: self.ends_at,
            interval: self
                .interval
                .ok_or_else(|| BuildError::missing_field("interval"))?,
            plan: self.plan.ok_or_else(|| BuildError::missing_field("plan"))?,
            started_at: self.started_at,
            status: self
                .status
                .ok_or_else(|| BuildError::missing_field("status"))?,
            trial_end: self.trial_end,
        })
    }
}
