pub use crate::prelude::*;

/// What a part of a post has on one of its channels instead of its own: its text there and, when `media` is given, the files it shows there. Each channel is checked on the media it receives.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct TextOverride {
    /// The channel's id, as `channels.list` answers it. The post must go to it.
    #[serde(rename = "channelId")]
    #[serde(default)]
    pub channel_id: String,
    /// The images and videos the part shows on this channel instead of its own, in order, 20 at most, each file once. An empty list shows none there. Left out, the channel shows the part's own media, and Peal answers it only on an override that gives some.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub media: Option<Vec<MediaAttachment>>,
    /// The text the part has on this channel, 65536 characters at most, never empty. To give a channel media alone, send the post's text here: it then stays the channel's text when the post's text changes.
    #[serde(default)]
    pub text: String,
}

impl TextOverride {
    pub fn builder() -> TextOverrideBuilder {
        <TextOverrideBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct TextOverrideBuilder {
    channel_id: Option<String>,
    media: Option<Vec<MediaAttachment>>,
    text: Option<String>,
}

impl TextOverrideBuilder {
    pub fn channel_id(mut self, value: impl Into<String>) -> Self {
        self.channel_id = Some(value.into());
        self
    }

    pub fn media(mut self, value: Vec<MediaAttachment>) -> Self {
        self.media = Some(value);
        self
    }

    pub fn text(mut self, value: impl Into<String>) -> Self {
        self.text = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`TextOverride`].
    /// This method will fail if any of the following fields are not set:
    /// - [`channel_id`](TextOverrideBuilder::channel_id)
    /// - [`text`](TextOverrideBuilder::text)
    pub fn build(self) -> Result<TextOverride, BuildError> {
        Ok(TextOverride {
            channel_id: self
                .channel_id
                .ok_or_else(|| BuildError::missing_field("channel_id"))?,
            media: self.media,
            text: self.text.ok_or_else(|| BuildError::missing_field("text"))?,
        })
    }
}
