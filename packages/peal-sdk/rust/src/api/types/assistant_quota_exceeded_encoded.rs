pub use crate::prelude::*;

/// The workspace used every assistant request it has today. Try again after `resetsAt`, or, on a server that bills, move to `planWithRoom`, which allows more, on the billing page (`billingUrl`).
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct AssistantQuotaExceededEncoded {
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
    /// The workspace's billing page in the web app; null on a server that does not bill, where the operator sets the allowance.
    #[serde(rename = "billingUrl")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub billing_url: Option<String>,
    /// How many assistant requests the workspace may send each day.
    #[serde(rename = "dailyLimit")]
    #[serde(default)]
    pub daily_limit: i64,
    /// The plan the workspace is on; null on a server that does not bill.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plan: Option<Plan>,
    /// The smallest larger plan that allows more requests a day; null on the largest plan and on a server that does not bill.
    #[serde(rename = "planWithRoom")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plan_with_room: Option<PaidPlan>,
    /// When the workspace's requests count from zero again, at midnight UTC (ISO 8601).
    #[serde(rename = "resetsAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub resets_at: DateTime<FixedOffset>,
}

impl AssistantQuotaExceededEncoded {
    pub fn builder() -> AssistantQuotaExceededEncodedBuilder {
        <AssistantQuotaExceededEncodedBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AssistantQuotaExceededEncodedBuilder {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    billing_url: Option<String>,
    daily_limit: Option<i64>,
    plan: Option<Plan>,
    plan_with_room: Option<PaidPlan>,
    resets_at: Option<DateTime<FixedOffset>>,
}

impl AssistantQuotaExceededEncodedBuilder {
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

    pub fn billing_url(mut self, value: impl Into<String>) -> Self {
        self.billing_url = Some(value.into());
        self
    }

    pub fn daily_limit(mut self, value: i64) -> Self {
        self.daily_limit = Some(value);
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

    pub fn resets_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.resets_at = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`AssistantQuotaExceededEncoded`].
    /// This method will fail if any of the following fields are not set:
    /// - [`daily_limit`](AssistantQuotaExceededEncodedBuilder::daily_limit)
    /// - [`resets_at`](AssistantQuotaExceededEncodedBuilder::resets_at)
    pub fn build(self) -> Result<AssistantQuotaExceededEncoded, BuildError> {
        Ok(AssistantQuotaExceededEncoded {
            code: self.code,
            message: self.message,
            request_id: self.request_id,
            billing_url: self.billing_url,
            daily_limit: self
                .daily_limit
                .ok_or_else(|| BuildError::missing_field("daily_limit"))?,
            plan: self.plan,
            plan_with_room: self.plan_with_room,
            resets_at: self
                .resets_at
                .ok_or_else(|| BuildError::missing_field("resets_at"))?,
        })
    }
}
