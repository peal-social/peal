pub use crate::prelude::*;

/// Query parameters for list
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct AutomationsFeedsListQueryRequest {
    /// Where the page starts: the `nextCursor` of the page before. The first page when left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
    /// How many feeds to answer, from 1 to 100. 50 when left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<String>,
}

impl AutomationsFeedsListQueryRequest {
    pub fn builder() -> AutomationsFeedsListQueryRequestBuilder {
        <AutomationsFeedsListQueryRequestBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct AutomationsFeedsListQueryRequestBuilder {
    cursor: Option<String>,
    limit: Option<String>,
}

impl AutomationsFeedsListQueryRequestBuilder {
    pub fn cursor(mut self, value: impl Into<String>) -> Self {
        self.cursor = Some(value.into());
        self
    }

    pub fn limit(mut self, value: impl Into<String>) -> Self {
        self.limit = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`AutomationsFeedsListQueryRequest`].
    pub fn build(self) -> Result<AutomationsFeedsListQueryRequest, BuildError> {
        Ok(AutomationsFeedsListQueryRequest {
            cursor: self.cursor,
            limit: self.limit,
        })
    }
}
