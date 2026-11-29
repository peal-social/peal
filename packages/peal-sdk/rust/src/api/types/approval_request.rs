pub use crate::prelude::*;

/// A request for a post to go out at a time, in a workspace where it needs an approval first, and what was decided: the record of who approved what, and when.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct ApprovalRequest {
    /// Who decided, and when. Null until someone approves the post or asks for changes.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub decision: Option<ApprovalRequestDecision>,
    /// The approval request's id. Send it back as `approvalId` to decide.
    #[serde(default)]
    pub id: String,
    /// The id of the post the approval is for.
    #[serde(rename = "postId")]
    #[serde(default)]
    pub post_id: String,
    /// When the approval was asked for, in UTC (ISO 8601).
    #[serde(rename = "requestedAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub requested_at: DateTime<FixedOffset>,
    /// The user id of the member who asked. Null when an API key did, and to whoever reads through a review link.
    #[serde(rename = "requestedBy")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub requested_by: Option<String>,
    /// The name of the member who asked. Null when an API key did, or when Peal no longer knows the member.
    #[serde(rename = "requestedByName")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub requested_by_name: Option<String>,
    /// How whoever asked reached Peal.
    #[serde(rename = "requestedVia")]
    pub requested_via: ApprovalOrigin,
    /// The time asked for, with the time zone it was chosen in.
    #[serde(default)]
    pub schedule: PostSchedule,
    /// Where the request stands.
    pub status: ApprovalStatus,
    /// A fingerprint (SHA-256, in hex) of what the post said when the approval was asked for: its text, its media and their alt text, its channels and its options on each. Send it back with `id` to decide.
    #[serde(rename = "subjectHash")]
    #[serde(default)]
    pub subject_hash: String,
}

impl ApprovalRequest {
    pub fn builder() -> ApprovalRequestBuilder {
        <ApprovalRequestBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ApprovalRequestBuilder {
    decision: Option<ApprovalRequestDecision>,
    id: Option<String>,
    post_id: Option<String>,
    requested_at: Option<DateTime<FixedOffset>>,
    requested_by: Option<String>,
    requested_by_name: Option<String>,
    requested_via: Option<ApprovalOrigin>,
    schedule: Option<PostSchedule>,
    status: Option<ApprovalStatus>,
    subject_hash: Option<String>,
}

impl ApprovalRequestBuilder {
    pub fn decision(mut self, value: ApprovalRequestDecision) -> Self {
        self.decision = Some(value);
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn post_id(mut self, value: impl Into<String>) -> Self {
        self.post_id = Some(value.into());
        self
    }

    pub fn requested_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.requested_at = Some(value);
        self
    }

    pub fn requested_by(mut self, value: impl Into<String>) -> Self {
        self.requested_by = Some(value.into());
        self
    }

    pub fn requested_by_name(mut self, value: impl Into<String>) -> Self {
        self.requested_by_name = Some(value.into());
        self
    }

    pub fn requested_via(mut self, value: ApprovalOrigin) -> Self {
        self.requested_via = Some(value);
        self
    }

    pub fn schedule(mut self, value: PostSchedule) -> Self {
        self.schedule = Some(value);
        self
    }

    pub fn status(mut self, value: ApprovalStatus) -> Self {
        self.status = Some(value);
        self
    }

    pub fn subject_hash(mut self, value: impl Into<String>) -> Self {
        self.subject_hash = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`ApprovalRequest`].
    /// This method will fail if any of the following fields are not set:
    /// - [`id`](ApprovalRequestBuilder::id)
    /// - [`post_id`](ApprovalRequestBuilder::post_id)
    /// - [`requested_at`](ApprovalRequestBuilder::requested_at)
    /// - [`requested_via`](ApprovalRequestBuilder::requested_via)
    /// - [`schedule`](ApprovalRequestBuilder::schedule)
    /// - [`status`](ApprovalRequestBuilder::status)
    /// - [`subject_hash`](ApprovalRequestBuilder::subject_hash)
    pub fn build(self) -> Result<ApprovalRequest, BuildError> {
        Ok(ApprovalRequest {
            decision: self.decision,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            post_id: self
                .post_id
                .ok_or_else(|| BuildError::missing_field("post_id"))?,
            requested_at: self
                .requested_at
                .ok_or_else(|| BuildError::missing_field("requested_at"))?,
            requested_by: self.requested_by,
            requested_by_name: self.requested_by_name,
            requested_via: self
                .requested_via
                .ok_or_else(|| BuildError::missing_field("requested_via"))?,
            schedule: self
                .schedule
                .ok_or_else(|| BuildError::missing_field("schedule"))?,
            status: self
                .status
                .ok_or_else(|| BuildError::missing_field("status"))?,
            subject_hash: self
                .subject_hash
                .ok_or_else(|| BuildError::missing_field("subject_hash"))?,
        })
    }
}
