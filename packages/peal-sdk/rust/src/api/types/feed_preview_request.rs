pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct FeedPreviewRequest {
    /// What the feed's posts say: 1000 characters at most and not blank, where `{title}`, `{link}` and `{summary}` are replaced by the item's (a summary gives 280 characters at most). Filled to the longest an item may give, it must still fit a post. By default the title, a blank line and the link.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub template: Option<String>,
    /// The feed's address: a public HTTPS address, 2048 characters at most.
    #[serde(default)]
    pub url: String,
}

impl FeedPreviewRequest {
    pub fn builder() -> FeedPreviewRequestBuilder {
        <FeedPreviewRequestBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct FeedPreviewRequestBuilder {
    template: Option<String>,
    url: Option<String>,
}

impl FeedPreviewRequestBuilder {
    pub fn template(mut self, value: impl Into<String>) -> Self {
        self.template = Some(value.into());
        self
    }

    pub fn url(mut self, value: impl Into<String>) -> Self {
        self.url = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`FeedPreviewRequest`].
    /// This method will fail if any of the following fields are not set:
    /// - [`url`](FeedPreviewRequestBuilder::url)
    pub fn build(self) -> Result<FeedPreviewRequest, BuildError> {
        Ok(FeedPreviewRequest {
            template: self.template,
            url: self.url.ok_or_else(|| BuildError::missing_field("url"))?,
        })
    }
}
