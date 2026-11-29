pub use crate::prelude::*;

/// Query parameters for list
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct AutomationsCommentRulesListQueryRequest {
    /// The `nextCursor` of the previous page, for the next one. Left out, the first page.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
    /// How many comment rules to answer, from 1 to 100. 50 when left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<String>,
    /// Lists only the rules in this status.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<CommentRuleStatus>,
}

impl AutomationsCommentRulesListQueryRequest {
    pub fn builder() -> AutomationsCommentRulesListQueryRequestBuilder {
        <AutomationsCommentRulesListQueryRequestBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AutomationsCommentRulesListQueryRequestBuilder {
    cursor: Option<String>,
    limit: Option<String>,
    status: Option<CommentRuleStatus>,
}

impl AutomationsCommentRulesListQueryRequestBuilder {
    pub fn cursor(mut self, value: impl Into<String>) -> Self {
        self.cursor = Some(value.into());
        self
    }

    pub fn limit(mut self, value: impl Into<String>) -> Self {
        self.limit = Some(value.into());
        self
    }

    pub fn status(mut self, value: CommentRuleStatus) -> Self {
        self.status = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`AutomationsCommentRulesListQueryRequest`].
    pub fn build(self) -> Result<AutomationsCommentRulesListQueryRequest, BuildError> {
        Ok(AutomationsCommentRulesListQueryRequest {
            cursor: self.cursor,
            limit: self.limit,
            status: self.status,
        })
    }
}
