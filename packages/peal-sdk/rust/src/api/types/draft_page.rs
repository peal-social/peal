pub use crate::prelude::*;

/// A page of drafts, newest first.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct DraftPage {
    /// The drafts of the page, newest first.
    #[serde(default)]
    pub items: Vec<Post>,
    /// The cursor of the next page, to send as `cursor`. Null on the last page.
    #[serde(rename = "nextCursor")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
}

impl DraftPage {
    pub fn builder() -> DraftPageBuilder {
        <DraftPageBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct DraftPageBuilder {
    items: Option<Vec<Post>>,
    next_cursor: Option<String>,
}

impl DraftPageBuilder {
    pub fn items(mut self, value: Vec<Post>) -> Self {
        self.items = Some(value);
        self
    }

    pub fn next_cursor(mut self, value: impl Into<String>) -> Self {
        self.next_cursor = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`DraftPage`].
    /// This method will fail if any of the following fields are not set:
    /// - [`items`](DraftPageBuilder::items)
    pub fn build(self) -> Result<DraftPage, BuildError> {
        Ok(DraftPage {
            items: self
                .items
                .ok_or_else(|| BuildError::missing_field("items"))?,
            next_cursor: self.next_cursor,
        })
    }
}
