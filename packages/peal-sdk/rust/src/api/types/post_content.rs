pub use crate::prelude::*;

/// What a post says: its first part (text, media and the text it has instead on some channels), which is all of most posts, then the parts that follow it and a poll, if any.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct PostContent {
    /// The parts after the first, in order, 24 at most: a thread or comments, depending on the platform. Left out, there are none; Peal always answers it. A post with parts is refused when it is scheduled on a platform that takes a post alone (`tooManyParts`). On Facebook Pages, Instagram, LinkedIn pages and YouTube, the one part after the first is a first comment, which the account posts under its post once it is live.
    #[serde(rename = "followUps")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub follow_ups: Option<Vec<PostPart>>,
    /// The images and videos it shows, in order, 20 at most, each file once.
    #[serde(default)]
    pub media: Vec<MediaAttachment>,
    /// The text, and optionally the media, it has instead on some of its channels, one override per channel at most.
    #[serde(default)]
    pub overrides: Vec<TextOverride>,
    /// A poll asked with the first part, on the platforms that take one. Left out or null, there is none; Peal answers it only on a post that has one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub poll: Option<Poll>,
    /// Its text, 65536 characters at most: plain text, with mentions and hashtags written as text. Each platform's own limit is checked when the post is scheduled.
    #[serde(default)]
    pub text: String,
}

impl PostContent {
    pub fn builder() -> PostContentBuilder {
        <PostContentBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PostContentBuilder {
    follow_ups: Option<Vec<PostPart>>,
    media: Option<Vec<MediaAttachment>>,
    overrides: Option<Vec<TextOverride>>,
    poll: Option<Poll>,
    text: Option<String>,
}

impl PostContentBuilder {
    pub fn follow_ups(mut self, value: Vec<PostPart>) -> Self {
        self.follow_ups = Some(value);
        self
    }

    pub fn media(mut self, value: Vec<MediaAttachment>) -> Self {
        self.media = Some(value);
        self
    }

    pub fn overrides(mut self, value: Vec<TextOverride>) -> Self {
        self.overrides = Some(value);
        self
    }

    pub fn poll(mut self, value: Poll) -> Self {
        self.poll = Some(value);
        self
    }

    pub fn text(mut self, value: impl Into<String>) -> Self {
        self.text = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`PostContent`].
    /// This method will fail if any of the following fields are not set:
    /// - [`media`](PostContentBuilder::media)
    /// - [`overrides`](PostContentBuilder::overrides)
    /// - [`text`](PostContentBuilder::text)
    pub fn build(self) -> Result<PostContent, BuildError> {
        Ok(PostContent {
            follow_ups: self.follow_ups,
            media: self
                .media
                .ok_or_else(|| BuildError::missing_field("media"))?,
            overrides: self
                .overrides
                .ok_or_else(|| BuildError::missing_field("overrides"))?,
            poll: self.poll,
            text: self.text.ok_or_else(|| BuildError::missing_field("text"))?,
        })
    }
}
