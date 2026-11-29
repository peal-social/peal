pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct FeedChange {
    /// Whether each item's picture is imported into the media library and attached to its post.
    #[serde(rename = "attachPicture")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attach_picture: Option<bool>,
    /// The ids of the channels its posts are for, in place of those it had.
    #[serde(rename = "channelIds")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channel_ids: Option<Vec<String>>,
    /// The id of a channel set whose channels its posts are for too, or null for none.
    #[serde(rename = "channelSetId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channel_set_id: Option<String>,
    /// Whether its items become drafts or posts on a queue.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mode: Option<FeedMode>,
    /// The id of the queue its posts go on, or null for the workspace's default queue.
    #[serde(rename = "queueId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub queue_id: Option<String>,
    /// `paused` pauses the feed. `active` sets a paused or stopped feed going again: Peal reads it at once, and the items it holds then never become posts.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<FeedChangeStatus>,
    /// What the feed's posts say: 1000 characters at most and not blank, where `{title}`, `{link}` and `{summary}` are replaced by the item's (a summary gives 280 characters at most). Filled to the longest an item may give, it must still fit a post. By default the title, a blank line and the link.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub template: Option<String>,
    /// The feed's address: a public HTTPS address, 2048 characters at most. Peal reads a new address at once, and the items it holds then never become posts.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

impl FeedChange {
    pub fn builder() -> FeedChangeBuilder {
        <FeedChangeBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct FeedChangeBuilder {
    attach_picture: Option<bool>,
    channel_ids: Option<Vec<String>>,
    channel_set_id: Option<String>,
    mode: Option<FeedMode>,
    queue_id: Option<String>,
    status: Option<FeedChangeStatus>,
    template: Option<String>,
    url: Option<String>,
}

impl FeedChangeBuilder {
    pub fn attach_picture(mut self, value: bool) -> Self {
        self.attach_picture = Some(value);
        self
    }

    pub fn channel_ids(mut self, value: Vec<String>) -> Self {
        self.channel_ids = Some(value);
        self
    }

    pub fn channel_set_id(mut self, value: impl Into<String>) -> Self {
        self.channel_set_id = Some(value.into());
        self
    }

    pub fn mode(mut self, value: FeedMode) -> Self {
        self.mode = Some(value);
        self
    }

    pub fn queue_id(mut self, value: impl Into<String>) -> Self {
        self.queue_id = Some(value.into());
        self
    }

    pub fn status(mut self, value: FeedChangeStatus) -> Self {
        self.status = Some(value);
        self
    }

    pub fn template(mut self, value: impl Into<String>) -> Self {
        self.template = Some(value.into());
        self
    }

    pub fn url(mut self, value: impl Into<String>) -> Self {
        self.url = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`FeedChange`].
    pub fn build(self) -> Result<FeedChange, BuildError> {
        Ok(FeedChange {
            attach_picture: self.attach_picture,
            channel_ids: self.channel_ids,
            channel_set_id: self.channel_set_id,
            mode: self.mode,
            queue_id: self.queue_id,
            status: self.status,
            template: self.template,
            url: self.url,
        })
    }
}
