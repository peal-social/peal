pub use crate::prelude::*;

/// An item as a preview reads it, and what the template writes from it.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct FeedPreviewItem {
    /// The item's link, an HTTP(S) address; null when it gives none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    /// The address of the item's picture, HTTP(S); null when it gives none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub picture: Option<String>,
    /// The date the item gives, in UTC (ISO 8601); null when it gives none.
    #[serde(rename = "publishedAt")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub published_at: Option<DateTime<FixedOffset>>,
    /// The item's summary, as plain text; null when it gives none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    /// What a post made from the item would say; null when the template would write nothing.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// The item's title; null when it gives none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
}

impl FeedPreviewItem {
    pub fn builder() -> FeedPreviewItemBuilder {
        <FeedPreviewItemBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct FeedPreviewItemBuilder {
    link: Option<String>,
    picture: Option<String>,
    published_at: Option<DateTime<FixedOffset>>,
    summary: Option<String>,
    text: Option<String>,
    title: Option<String>,
}

impl FeedPreviewItemBuilder {
    pub fn link(mut self, value: impl Into<String>) -> Self {
        self.link = Some(value.into());
        self
    }

    pub fn picture(mut self, value: impl Into<String>) -> Self {
        self.picture = Some(value.into());
        self
    }

    pub fn published_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.published_at = Some(value);
        self
    }

    pub fn summary(mut self, value: impl Into<String>) -> Self {
        self.summary = Some(value.into());
        self
    }

    pub fn text(mut self, value: impl Into<String>) -> Self {
        self.text = Some(value.into());
        self
    }

    pub fn title(mut self, value: impl Into<String>) -> Self {
        self.title = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`FeedPreviewItem`].
    pub fn build(self) -> Result<FeedPreviewItem, BuildError> {
        Ok(FeedPreviewItem {
            link: self.link,
            picture: self.picture,
            published_at: self.published_at,
            summary: self.summary,
            text: self.text,
            title: self.title,
        })
    }
}
