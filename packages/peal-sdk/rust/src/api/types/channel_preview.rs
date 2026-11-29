pub use crate::prelude::*;

/// What a post would be on one of its channels: its first part as the channel receives it, counted as the platform counts it, the parts after it, and what the platform or the account would refuse.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ChannelPreview {
    /// The channel's id, as `channels.list` answers it.
    #[serde(rename = "channelId")]
    #[serde(default)]
    pub channel_id: String,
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
    /// The parts after the first, in order; none for a post alone. They are previewed whether or not the platform takes parts: where it takes none, `violations` holds `tooManyParts`.
    #[serde(default)]
    pub parts: Vec<PartPreview>,
    /// The channel's platform.
    pub platform: Platform,
    /// The text the channel receives for the first part: its override there, or the post's own, signatures included.
    #[serde(default)]
    pub text: String,
    /// Its length against each of the platform's limits, one per limit: Bluesky counts graphemes and bytes. None where the format the options choose sends no text.
    #[serde(rename = "textCounts")]
    #[serde(default)]
    pub text_counts: Vec<TextCount>,
    /// True when the post has text for the channel and its format (a story) goes out without it: a note, not a violation. Left out otherwise.
    #[serde(rename = "textNotSent")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text_not_sent: Option<bool>,
    /// Everything the platform, or the account, would refuse on this channel; a violation of a later part names it by `part`.
    #[serde(default)]
    pub violations: Vec<ContentViolation>,
}

impl ChannelPreview {
    pub fn builder() -> ChannelPreviewBuilder {
        <ChannelPreviewBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ChannelPreviewBuilder {
    channel_id: Option<String>,
    hashtags: Option<LimitedCount>,
    links: Option<LimitedCount>,
    media: Option<LimitedCount>,
    mentions: Option<LimitedCount>,
    parts: Option<Vec<PartPreview>>,
    platform: Option<Platform>,
    text: Option<String>,
    text_counts: Option<Vec<TextCount>>,
    text_not_sent: Option<bool>,
    violations: Option<Vec<ContentViolation>>,
}

impl ChannelPreviewBuilder {
    pub fn channel_id(mut self, value: impl Into<String>) -> Self {
        self.channel_id = Some(value.into());
        self
    }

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

    pub fn parts(mut self, value: Vec<PartPreview>) -> Self {
        self.parts = Some(value);
        self
    }

    pub fn platform(mut self, value: Platform) -> Self {
        self.platform = Some(value);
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

    pub fn text_not_sent(mut self, value: bool) -> Self {
        self.text_not_sent = Some(value);
        self
    }

    pub fn violations(mut self, value: Vec<ContentViolation>) -> Self {
        self.violations = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`ChannelPreview`].
    /// This method will fail if any of the following fields are not set:
    /// - [`channel_id`](ChannelPreviewBuilder::channel_id)
    /// - [`hashtags`](ChannelPreviewBuilder::hashtags)
    /// - [`links`](ChannelPreviewBuilder::links)
    /// - [`media`](ChannelPreviewBuilder::media)
    /// - [`mentions`](ChannelPreviewBuilder::mentions)
    /// - [`parts`](ChannelPreviewBuilder::parts)
    /// - [`platform`](ChannelPreviewBuilder::platform)
    /// - [`text`](ChannelPreviewBuilder::text)
    /// - [`text_counts`](ChannelPreviewBuilder::text_counts)
    /// - [`violations`](ChannelPreviewBuilder::violations)
    pub fn build(self) -> Result<ChannelPreview, BuildError> {
        Ok(ChannelPreview {
            channel_id: self
                .channel_id
                .ok_or_else(|| BuildError::missing_field("channel_id"))?,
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
            parts: self
                .parts
                .ok_or_else(|| BuildError::missing_field("parts"))?,
            platform: self
                .platform
                .ok_or_else(|| BuildError::missing_field("platform"))?,
            text: self.text.ok_or_else(|| BuildError::missing_field("text"))?,
            text_counts: self
                .text_counts
                .ok_or_else(|| BuildError::missing_field("text_counts"))?,
            text_not_sent: self.text_not_sent,
            violations: self
                .violations
                .ok_or_else(|| BuildError::missing_field("violations"))?,
        })
    }
}
