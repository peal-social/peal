pub use crate::prelude::*;

/// One slide of a slide video: an image, with an optional caption and motion.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct Slide {
    /// A line shown over the bottom of the slide, white on a dark band, as plain text, 120 characters at most. Left out or blank, none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub caption: Option<String>,
    /// The id of a ready JPEG or PNG image of the workspace's library, as `media.list` answers it.
    #[serde(rename = "mediaId")]
    #[serde(default)]
    pub media_id: String,
    /// How the slide moves. Left out, `none`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub motion: Option<SlideMotion>,
}

impl Slide {
    pub fn builder() -> SlideBuilder {
        <SlideBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct SlideBuilder {
    caption: Option<String>,
    media_id: Option<String>,
    motion: Option<SlideMotion>,
}

impl SlideBuilder {
    pub fn caption(mut self, value: impl Into<String>) -> Self {
        self.caption = Some(value.into());
        self
    }

    pub fn media_id(mut self, value: impl Into<String>) -> Self {
        self.media_id = Some(value.into());
        self
    }

    pub fn motion(mut self, value: SlideMotion) -> Self {
        self.motion = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`Slide`].
    /// This method will fail if any of the following fields are not set:
    /// - [`media_id`](SlideBuilder::media_id)
    pub fn build(self) -> Result<Slide, BuildError> {
        Ok(Slide {
            caption: self.caption,
            media_id: self
                .media_id
                .ok_or_else(|| BuildError::missing_field("media_id"))?,
            motion: self.motion,
        })
    }
}
