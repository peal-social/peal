pub use crate::prelude::*;

/// Query parameters for list
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct AutomationsFollowUpsListQueryRequest {
    /// Where the page starts: the `nextCursor` of the page before. The first page when left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
    /// How many rules to answer, from 1 to 100. 50 when left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<String>,
    /// Answers only the rules of this post.
    #[serde(rename = "postId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub post_id: Option<String>,
    /// Where a follow-up rule is. `active`: it acts. `paused`: it sends nothing until it is set going again. `ended`: it acts no more, and `endedReason` says why.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<FollowUpRuleStatus>,
}

impl AutomationsFollowUpsListQueryRequest {
    pub fn builder() -> AutomationsFollowUpsListQueryRequestBuilder {
        <AutomationsFollowUpsListQueryRequestBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AutomationsFollowUpsListQueryRequestBuilder {
    cursor: Option<String>,
    limit: Option<String>,
    post_id: Option<String>,
    status: Option<FollowUpRuleStatus>,
}

impl AutomationsFollowUpsListQueryRequestBuilder {
    pub fn cursor(mut self, value: impl Into<String>) -> Self {
        self.cursor = Some(value.into());
        self
    }

    pub fn limit(mut self, value: impl Into<String>) -> Self {
        self.limit = Some(value.into());
        self
    }

    pub fn post_id(mut self, value: impl Into<String>) -> Self {
        self.post_id = Some(value.into());
        self
    }

    pub fn status(mut self, value: FollowUpRuleStatus) -> Self {
        self.status = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`AutomationsFollowUpsListQueryRequest`].
    pub fn build(self) -> Result<AutomationsFollowUpsListQueryRequest, BuildError> {
        Ok(AutomationsFollowUpsListQueryRequest {
            cursor: self.cursor,
            limit: self.limit,
            post_id: self.post_id,
            status: self.status,
        })
    }
}
