pub use crate::prelude::*;

/// What a post on a platform may hold, as far as Peal checks it before the post goes out. The platform may refuse more.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PlatformCapabilities {
    /// What Peal reads of the posts and the account there.
    #[serde(default)]
    pub analytics: PlatformCapabilitiesAnalytics,
    /// The parts a post may have there after its first. Null when the platform, or this server, takes a post alone: a post with more parts is refused there when it is scheduled (`tooManyParts`).
    #[serde(rename = "followUps")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub follow_ups: Option<FollowUpCapabilities>,
    /// What Peal can do to a post once it is live there.
    #[serde(rename = "livePost")]
    #[serde(default)]
    pub live_post: LivePostCapabilities,
    /// What the platform tells about an account, for the options that refer to it. Run one with `channels.lookups.run`.
    #[serde(default)]
    pub lookups: Vec<LookupDescription>,
    /// What a feed post takes of images and videos there.
    #[serde(default)]
    pub media: MediaCapabilities,
    /// The fields of a draft's `options` on a channel of this platform, and the rules between them. Both empty where the platform takes no options.
    #[serde(default)]
    pub options: PlatformCapabilitiesOptions,
    /// The platform described.
    pub platform: Platform,
    /// The poll a post may ask there with its first part. Left out where Peal sends no poll: a post asking one is refused there (`pollNotSupported`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub poll: Option<PollCapabilities>,
    /// The kinds of post whose rules differ from a feed post's there (an Instagram story, a Facebook story or reel), each chosen by the options' `format`. Left out where the platform has none.
    #[serde(rename = "postFormats")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub post_formats: Option<Vec<PostFormatCapabilities>>,
    /// What the platform takes of a post's text.
    #[serde(default)]
    pub text: TextCapabilities,
    /// The version of this description, 1 today. It goes up when a field changes meaning or leaves; fields, platforms, lookups and restrictions are added under the same version, so skip what you do not know.
    #[serde(default)]
    pub version: i64,
}

impl PlatformCapabilities {
    pub fn builder() -> PlatformCapabilitiesBuilder {
        <PlatformCapabilitiesBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PlatformCapabilitiesBuilder {
    analytics: Option<PlatformCapabilitiesAnalytics>,
    follow_ups: Option<FollowUpCapabilities>,
    live_post: Option<LivePostCapabilities>,
    lookups: Option<Vec<LookupDescription>>,
    media: Option<MediaCapabilities>,
    options: Option<PlatformCapabilitiesOptions>,
    platform: Option<Platform>,
    poll: Option<PollCapabilities>,
    post_formats: Option<Vec<PostFormatCapabilities>>,
    text: Option<TextCapabilities>,
    version: Option<i64>,
}

impl PlatformCapabilitiesBuilder {
    pub fn analytics(mut self, value: PlatformCapabilitiesAnalytics) -> Self {
        self.analytics = Some(value);
        self
    }

    pub fn follow_ups(mut self, value: FollowUpCapabilities) -> Self {
        self.follow_ups = Some(value);
        self
    }

    pub fn live_post(mut self, value: LivePostCapabilities) -> Self {
        self.live_post = Some(value);
        self
    }

    pub fn lookups(mut self, value: Vec<LookupDescription>) -> Self {
        self.lookups = Some(value);
        self
    }

    pub fn media(mut self, value: MediaCapabilities) -> Self {
        self.media = Some(value);
        self
    }

    pub fn options(mut self, value: PlatformCapabilitiesOptions) -> Self {
        self.options = Some(value);
        self
    }

    pub fn platform(mut self, value: Platform) -> Self {
        self.platform = Some(value);
        self
    }

    pub fn poll(mut self, value: PollCapabilities) -> Self {
        self.poll = Some(value);
        self
    }

    pub fn post_formats(mut self, value: Vec<PostFormatCapabilities>) -> Self {
        self.post_formats = Some(value);
        self
    }

    pub fn text(mut self, value: TextCapabilities) -> Self {
        self.text = Some(value);
        self
    }

    pub fn version(mut self, value: i64) -> Self {
        self.version = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`PlatformCapabilities`].
    /// This method will fail if any of the following fields are not set:
    /// - [`analytics`](PlatformCapabilitiesBuilder::analytics)
    /// - [`live_post`](PlatformCapabilitiesBuilder::live_post)
    /// - [`lookups`](PlatformCapabilitiesBuilder::lookups)
    /// - [`media`](PlatformCapabilitiesBuilder::media)
    /// - [`options`](PlatformCapabilitiesBuilder::options)
    /// - [`platform`](PlatformCapabilitiesBuilder::platform)
    /// - [`text`](PlatformCapabilitiesBuilder::text)
    /// - [`version`](PlatformCapabilitiesBuilder::version)
    pub fn build(self) -> Result<PlatformCapabilities, BuildError> {
        Ok(PlatformCapabilities {
            analytics: self
                .analytics
                .ok_or_else(|| BuildError::missing_field("analytics"))?,
            follow_ups: self.follow_ups,
            live_post: self
                .live_post
                .ok_or_else(|| BuildError::missing_field("live_post"))?,
            lookups: self
                .lookups
                .ok_or_else(|| BuildError::missing_field("lookups"))?,
            media: self
                .media
                .ok_or_else(|| BuildError::missing_field("media"))?,
            options: self
                .options
                .ok_or_else(|| BuildError::missing_field("options"))?,
            platform: self
                .platform
                .ok_or_else(|| BuildError::missing_field("platform"))?,
            poll: self.poll,
            post_formats: self.post_formats,
            text: self.text.ok_or_else(|| BuildError::missing_field("text"))?,
            version: self
                .version
                .ok_or_else(|| BuildError::missing_field("version"))?,
        })
    }
}
