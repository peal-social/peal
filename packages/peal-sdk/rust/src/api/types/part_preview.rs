pub use crate::prelude::*;

/// What a part of a post after its first would be on a channel, counted as the platform counts it.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct PartPreview {
    /// How many hashtags it holds.
    #[serde(default)]
    pub hashtags: LimitedCount,
    /// How many different links it holds.
    #[serde(default)]
    pub links: LimitedCount,
    /// How many images and videos the channel receives with it.
    #[serde(default)]
    pub media: LimitedCount,
    /// How many mentions it holds.
    #[serde(default)]
    pub mentions: LimitedCount,
    /// The part's place, from 1: the place a violation of this part names.
    #[serde(default)]
    pub part: i64,
    /// The text the channel receives for the part.
    #[serde(default)]
    pub text: String,
    /// Its length against each of the platform's limits, one per limit: Bluesky counts graphemes and bytes. None where the format the options choose sends no text.
    #[serde(rename = "textCounts")]
    #[serde(default)]
    pub text_counts: Vec<TextCount>,
}

impl PartPreview {
    pub fn builder() -> PartPreviewBuilder {
        <PartPreviewBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PartPreviewBuilder {
    hashtags: Option<LimitedCount>,
    links: Option<LimitedCount>,
    media: Option<LimitedCount>,
    mentions: Option<LimitedCount>,
    part: Option<i64>,
    text: Option<String>,
    text_counts: Option<Vec<TextCount>>,
}

impl PartPreviewBuilder {
    pub fn hashtags(mut self, value: LimitedCount) -> Self {
        self.hashtags = Some(value);
        self
    }

    pub fn links(mut self, value: LimitedCount) -> Self {
        self.links = Some(value);
        self
    }

    pub fn media(mut self, value: LimitedCount) -> Self {
        self.media = Some(value);
        self
    }

    pub fn mentions(mut self, value: LimitedCount) -> Self {
        self.mentions = Some(value);
        self
    }

    pub fn part(mut self, value: i64) -> Self {
        self.part = Some(value);
        self
    }

    pub fn text(mut self, value: impl Into<String>) -> Self {
        self.text = Some(value.into());
        self
    }

    pub fn text_counts(mut self, value: Vec<TextCount>) -> Self {
        self.text_counts = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`PartPreview`].
    /// This method will fail if any of the following fields are not set:
    /// - [`hashtags`](PartPreviewBuilder::hashtags)
    /// - [`links`](PartPreviewBuilder::links)
    /// - [`media`](PartPreviewBuilder::media)
    /// - [`mentions`](PartPreviewBuilder::mentions)
    /// - [`part`](PartPreviewBuilder::part)
    /// - [`text`](PartPreviewBuilder::text)
    /// - [`text_counts`](PartPreviewBuilder::text_counts)
    pub fn build(self) -> Result<PartPreview, BuildError> {
        Ok(PartPreview {
            hashtags: self
                .hashtags
                .ok_or_else(|| BuildError::missing_field("hashtags"))?,
            links: self
                .links
                .ok_or_else(|| BuildError::missing_field("links"))?,
            media: self
                .media
                .ok_or_else(|| BuildError::missing_field("media"))?,
            mentions: self
                .mentions
                .ok_or_else(|| BuildError::missing_field("mentions"))?,
            part: self.part.ok_or_else(|| BuildError::missing_field("part"))?,
            text: self.text.ok_or_else(|| BuildError::missing_field("text"))?,
            text_counts: self
                .text_counts
                .ok_or_else(|| BuildError::missing_field("text_counts"))?,
        })
    }
}
