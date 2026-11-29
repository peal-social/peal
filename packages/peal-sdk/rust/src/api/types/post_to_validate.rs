pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct PostToValidate {
    /// True to let the same content go to a channel that already has it from another post less than 23 hours from its time. Left out or false, that is refused (DuplicatePost).
    #[serde(rename = "allowDuplicate")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub allow_duplicate: Option<bool>,
    /// The ids of the channels it goes to, as `channels.list` answers them.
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
    /// The options it has on some of its channels, whose platform takes them, once per channel. A channel it gives none on takes the channel's default options.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub options: Option<Vec<ChannelOptions>>,
    /// As `posts.create` takes it. The check counts the text as written, which a short address never makes longer.
    #[serde(rename = "shortenLinks")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shorten_links: Option<bool>,
    /// The id of a signature of the workspace to put under its text on every channel, as `posts.signatures.list` answers it.
    #[serde(rename = "signatureId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub signature_id: Option<String>,
    /// When it would go out. Left out, as for a draft, neither the time nor the plan's room is checked.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub when: Option<PostTiming>,
}

impl PostToValidate {
    pub fn builder() -> PostToValidateBuilder {
        <PostToValidateBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PostToValidateBuilder {
    allow_duplicate: Option<bool>,
    channel_ids: Option<Vec<String>>,
    channel_sets: Option<Vec<String>>,
    content: Option<PostContent>,
    default_signatures: Option<bool>,
    options: Option<Vec<ChannelOptions>>,
    shorten_links: Option<bool>,
    signature_id: Option<String>,
    when: Option<PostTiming>,
}

impl PostToValidateBuilder {
    pub fn allow_duplicate(mut self, value: bool) -> Self {
        self.allow_duplicate = Some(value);
        self
    }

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

    pub fn when(mut self, value: PostTiming) -> Self {
        self.when = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`PostToValidate`].
    /// This method will fail if any of the following fields are not set:
    /// - [`channel_ids`](PostToValidateBuilder::channel_ids)
    /// - [`content`](PostToValidateBuilder::content)
    pub fn build(self) -> Result<PostToValidate, BuildError> {
        Ok(PostToValidate {
            allow_duplicate: self.allow_duplicate,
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
            when: self.when,
        })
    }
}
