pub use crate::prelude::*;

/// A page of the workspace's channels, oldest first.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct ChannelPage {
    /// How many channels match the `platform` and `q` asked for, by status, whatever `status` asked for.
    #[serde(default)]
    pub counts: ChannelPageCounts,
    /// The channels of this page, oldest first.
    #[serde(default)]
    pub items: Vec<Channel>,
    /// Pass it as `cursor`, with the same filters, for the next page. Null on the last page.
    #[serde(rename = "nextCursor")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
}

impl ChannelPage {
    pub fn builder() -> ChannelPageBuilder {
        <ChannelPageBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ChannelPageBuilder {
    counts: Option<ChannelPageCounts>,
    items: Option<Vec<Channel>>,
    next_cursor: Option<String>,
}

impl ChannelPageBuilder {
    pub fn counts(mut self, value: ChannelPageCounts) -> Self {
        self.counts = Some(value);
        self
    }

    pub fn items(mut self, value: Vec<Channel>) -> Self {
        self.items = Some(value);
        self
    }

    pub fn next_cursor(mut self, value: impl Into<String>) -> Self {
        self.next_cursor = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`ChannelPage`].
    /// This method will fail if any of the following fields are not set:
    /// - [`counts`](ChannelPageBuilder::counts)
    /// - [`items`](ChannelPageBuilder::items)
    pub fn build(self) -> Result<ChannelPage, BuildError> {
        Ok(ChannelPage {
            counts: self
                .counts
                .ok_or_else(|| BuildError::missing_field("counts"))?,
            items: self
                .items
                .ok_or_else(|| BuildError::missing_field("items"))?,
            next_cursor: self.next_cursor,
        })
    }
}
