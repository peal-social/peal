pub use crate::prelude::*;

/// A page of the locations that have reviews.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct InboxReviewThreadPage {
    /// The locations on this page.
    #[serde(default)]
    pub items: Vec<InboxReviewThread>,
    /// Pass it as `cursor` for the next page. Null on the last one.
    #[serde(rename = "nextCursor")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
}

impl InboxReviewThreadPage {
    pub fn builder() -> InboxReviewThreadPageBuilder {
        <InboxReviewThreadPageBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct InboxReviewThreadPageBuilder {
    items: Option<Vec<InboxReviewThread>>,
    next_cursor: Option<String>,
}

impl InboxReviewThreadPageBuilder {
    pub fn items(mut self, value: Vec<InboxReviewThread>) -> Self {
        self.items = Some(value);
        self
    }

    pub fn next_cursor(mut self, value: impl Into<String>) -> Self {
        self.next_cursor = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`InboxReviewThreadPage`].
    /// This method will fail if any of the following fields are not set:
    /// - [`items`](InboxReviewThreadPageBuilder::items)
    pub fn build(self) -> Result<InboxReviewThreadPage, BuildError> {
        Ok(InboxReviewThreadPage {
            items: self
                .items
                .ok_or_else(|| BuildError::missing_field("items"))?,
            next_cursor: self.next_cursor,
        })
    }
}
