pub use crate::prelude::*;

/// A draft as a member writes it: what it says, the channels it is for so far, and the options it has on some of them. Its text, media and options are checked against each platform's rules when it is scheduled.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct PostDraft {
    /// The ids of the channels it is for so far, as `channels.list` answers them. May be empty.
    #[serde(rename = "channelIds")]
    #[serde(default)]
    pub channel_ids: Vec<String>,
    /// The channel sets it goes to as well, each named by its id or its name, whatever its case: their connected channels, with the options each set keeps for them where the post gives none.
    #[serde(rename = "channelSets")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channel_sets: Option<Vec<String>>,
    /// What it says.
    #[serde(default)]
    pub content: PostContent,
    /// True to put each channel's default signature under its text: the workspace's under the post's text, and a platform's or a channel's own under the text that channel has instead. A signature is never added under a text that already ends with it.
    #[serde(rename = "defaultSignatures")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_signatures: Option<bool>,
    /// The options it has on some of its channels, whose platform takes them, once per channel. A channel it gives none on takes the channel's default options. Left out, none: an update replaces them all.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub options: Option<Vec<ChannelOptions>>,
    /// True to send its links shortened, where the server has short links (`links.status`): each link written with http:// or https:// and longer than a short address goes out as one, per channel. The text kept stays as written; Pinterest, Instagram and TikTok get links as written, as does a link to a channel's own platform, and an edit of a live post sends the text as written. False sends them as written. Left out, a new draft takes the workspace's default (`byDefault`) when it is made, and keeps it; an update keeps the draft's own.
    #[serde(rename = "shortenLinks")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shorten_links: Option<bool>,
    /// The id of a signature of the workspace to put under its text on every channel, as `posts.signatures.list` answers it.
    #[serde(rename = "signatureId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub signature_id: Option<String>,
    /// The ids of the workspace's tags to file it under, 10 at most, each once. Left out, a new draft has none and an update keeps those the draft has.
    #[serde(rename = "tagIds")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tag_ids: Option<Vec<String>>,
}

impl PostDraft {
    pub fn builder() -> PostDraftBuilder {
        <PostDraftBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PostDraftBuilder {
    channel_ids: Option<Vec<String>>,
    channel_sets: Option<Vec<String>>,
    content: Option<PostContent>,
    default_signatures: Option<bool>,
    options: Option<Vec<ChannelOptions>>,
    shorten_links: Option<bool>,
    signature_id: Option<String>,
    tag_ids: Option<Vec<String>>,
}

impl PostDraftBuilder {
    pub fn channel_ids(mut self, value: Vec<String>) -> Self {
        self.channel_ids = Some(value);
        self
    }

    pub fn channel_sets(mut self, value: Vec<String>) -> Self {
        self.channel_sets = Some(value);
        self
    }

    pub fn content(mut self, value: PostContent) -> Self {
        self.content = Some(value);
        self
    }

    pub fn default_signatures(mut self, value: bool) -> Self {
        self.default_signatures = Some(value);
        self
    }

    pub fn options(mut self, value: Vec<ChannelOptions>) -> Self {
        self.options = Some(value);
        self
    }

    pub fn shorten_links(mut self, value: bool) -> Self {
        self.shorten_links = Some(value);
        self
    }

    pub fn signature_id(mut self, value: impl Into<String>) -> Self {
        self.signature_id = Some(value.into());
        self
    }

    pub fn tag_ids(mut self, value: Vec<String>) -> Self {
        self.tag_ids = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`PostDraft`].
    /// This method will fail if any of the following fields are not set:
    /// - [`channel_ids`](PostDraftBuilder::channel_ids)
    /// - [`content`](PostDraftBuilder::content)
    pub fn build(self) -> Result<PostDraft, BuildError> {
        Ok(PostDraft {
            channel_ids: self
                .channel_ids
                .ok_or_else(|| BuildError::missing_field("channel_ids"))?,
            channel_sets: self.channel_sets,
            content: self
                .content
                .ok_or_else(|| BuildError::missing_field("content"))?,
            default_signatures: self.default_signatures,
            options: self.options,
            shorten_links: self.shorten_links,
            signature_id: self.signature_id,
            tag_ids: self.tag_ids,
        })
    }
}
