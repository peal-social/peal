pub use crate::prelude::*;

/// The workspace's plan (`plan`) allows `allowed` of `limit`, across every workspace of its billing account, and holds `used`: nothing was changed. `planWithRoom` is `payAsYouGo` when a payment method gives room (as for a third connected account on the free tier), which an owner or an admin adds by ordering on the billing page (`billingUrl`); it is null when no plan holds that much. Removing some makes room too. A workspace holding more than its plan allows, as after a subscription ended, adds nothing until it is back within it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct PlanLimitReachedEncoded {
    /// The kind of object, always `PlanLimitReached`.
    #[serde(rename = "_tag")]
    pub tag: PlanLimitReachedEncodedTag,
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
    /// How many of `limit` the plan allows; a count of bytes for `mediaStorage`.
    #[serde(default)]
    pub allowed: i64,
    /// The workspace's billing page in the web app, where an owner or an admin orders a plan.
    #[serde(rename = "billingUrl")]
    #[serde(default)]
    pub billing_url: String,
    /// What the plan allows no more of.
    pub limit: PlanLimit,
    /// The plan the workspace is on.
    pub plan: Plan,
    /// The plan with room for what was refused: `payAsYouGo` when a payment method gives room; null when no plan holds that much.
    #[serde(rename = "planWithRoom")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plan_with_room: Option<PaidPlan>,
    /// How many the workspace holds now, counted as the limit counts them: more than `allowed` after a move to a smaller plan.
    #[serde(default)]
    pub used: i64,
}

impl PlanLimitReachedEncoded {
    pub fn builder() -> PlanLimitReachedEncodedBuilder {
        <PlanLimitReachedEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PlanLimitReachedEncodedBuilder {
    tag: Option<PlanLimitReachedEncodedTag>,
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    allowed: Option<i64>,
    billing_url: Option<String>,
    limit: Option<PlanLimit>,
    plan: Option<Plan>,
    plan_with_room: Option<PaidPlan>,
    used: Option<i64>,
}

impl PlanLimitReachedEncodedBuilder {
    pub fn tag(mut self, value: PlanLimitReachedEncodedTag) -> Self {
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

    pub fn limit(mut self, value: PlanLimit) -> Self {
        self.limit = Some(value);
        self
    }

    pub fn plan(mut self, value: Plan) -> Self {
        self.plan = Some(value);
        self
    }

    pub fn plan_with_room(mut self, value: PaidPlan) -> Self {
        self.plan_with_room = Some(value);
        self
    }

    pub fn used(mut self, value: i64) -> Self {
        self.used = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`PlanLimitReachedEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`tag`](PlanLimitReachedEncodedBuilder::tag)
    /// - [`allowed`](PlanLimitReachedEncodedBuilder::allowed)
    /// - [`billing_url`](PlanLimitReachedEncodedBuilder::billing_url)
    /// - [`limit`](PlanLimitReachedEncodedBuilder::limit)
    /// - [`plan`](PlanLimitReachedEncodedBuilder::plan)
    /// - [`used`](PlanLimitReachedEncodedBuilder::used)
    pub fn build(self) -> Result<PlanLimitReachedEncoded, BuildError> {
        Ok(PlanLimitReachedEncoded {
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
            limit: self
                .limit
                .ok_or_else(|| BuildError::missing_field("limit"))?,
            plan: self.plan.ok_or_else(|| BuildError::missing_field("plan"))?,
            plan_with_room: self.plan_with_room,
            used: self.used.ok_or_else(|| BuildError::missing_field("used"))?,
        })
    }
}
