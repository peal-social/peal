pub use crate::prelude::*;

/// A request Peal sent the ad network for a boost, from the boost's journal.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct BoostStep {
    /// When the request ended, in UTC (ISO 8601); null while it is in flight.
    #[serde(rename = "finishedAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub finished_at: Option<DateTime<FixedOffset>>,
    /// The network's own code for its refusal; null otherwise.
    #[serde(rename = "networkCode")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub network_code: Option<String>,
    /// How the request ended; null while it is in flight.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub outcome: Option<BoostStepOutcome>,
    /// When Peal sent the request, in UTC (ISO 8601).
    #[serde(rename = "startedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub started_at: DateTime<FixedOffset>,
    /// What the request did: make the campaign, its ad set or its ad, each paused (`createCampaign`, `createAdSet`, `createAd`); turn the ad, the ad set or the campaign on (`activateAd`, `activateAdSet`, `activateCampaign`, the one request that spends); or `pause` or `resume` the boost.
    pub step: BoostStepStep,
}

impl BoostStep {
    pub fn builder() -> BoostStepBuilder {
        <BoostStepBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct BoostStepBuilder {
    finished_at: Option<DateTime<FixedOffset>>,
    network_code: Option<String>,
    outcome: Option<BoostStepOutcome>,
    started_at: Option<DateTime<FixedOffset>>,
    step: Option<BoostStepStep>,
}

impl BoostStepBuilder {
    pub fn finished_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.finished_at = Some(value);
        self
    }

    pub fn network_code(mut self, value: impl Into<String>) -> Self {
        self.network_code = Some(value.into());
        self
    }

    pub fn outcome(mut self, value: BoostStepOutcome) -> Self {
        self.outcome = Some(value);
        self
    }

    pub fn started_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.started_at = Some(value);
        self
    }

    pub fn step(mut self, value: BoostStepStep) -> Self {
        self.step = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`BoostStep`].
    /// This method will fail if any of the following fields are not set:
    /// - [`started_at`](BoostStepBuilder::started_at)
    /// - [`step`](BoostStepBuilder::step)
    pub fn build(self) -> Result<BoostStep, BuildError> {
        Ok(BoostStep {
            finished_at: self.finished_at,
            network_code: self.network_code,
            outcome: self.outcome,
            started_at: self
                .started_at
                .ok_or_else(|| BuildError::missing_field("started_at"))?,
            step: self.step.ok_or_else(|| BuildError::missing_field("step"))?,
        })
    }
}
