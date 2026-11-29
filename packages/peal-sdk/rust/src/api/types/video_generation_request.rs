pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct VideoGenerationRequest {
    /// The video's shape, among those the chosen provider makes (the `aspects` of its `video` offer).
    pub aspect: ImageAspect,
    /// How long the video lasts, in whole seconds, from 1 to 60 and within what the chosen provider takes (the `durations` of its `video` offer). Left out, the provider picks.
    #[serde(rename = "durationSeconds")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_seconds: Option<i64>,
    /// The id of a ready image of the media library to start the video from, for a provider that takes one (`imageInput` in its `video` offer).
    #[serde(rename = "imageMediaId")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_media_id: Option<String>,
    /// What the video should show, as plain text, sent to the provider as it is: 1 to 1000 characters (AssistantInputRejected otherwise).
    #[serde(default)]
    pub prompt: String,
}

impl VideoGenerationRequest {
    pub fn builder() -> VideoGenerationRequestBuilder {
        <VideoGenerationRequestBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct VideoGenerationRequestBuilder {
    aspect: Option<ImageAspect>,
    duration_seconds: Option<i64>,
    image_media_id: Option<String>,
    prompt: Option<String>,
}

impl VideoGenerationRequestBuilder {
    pub fn aspect(mut self, value: ImageAspect) -> Self {
        self.aspect = Some(value);
        self
    }

    pub fn duration_seconds(mut self, value: i64) -> Self {
        self.duration_seconds = Some(value);
        self
    }

    pub fn image_media_id(mut self, value: impl Into<String>) -> Self {
        self.image_media_id = Some(value.into());
        self
    }

    pub fn prompt(mut self, value: impl Into<String>) -> Self {
        self.prompt = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`VideoGenerationRequest`].
    /// This method will fail if any of the following fields are not set:
    /// - [`aspect`](VideoGenerationRequestBuilder::aspect)
    /// - [`prompt`](VideoGenerationRequestBuilder::prompt)
    pub fn build(self) -> Result<VideoGenerationRequest, BuildError> {
        Ok(VideoGenerationRequest {
            aspect: self
                .aspect
                .ok_or_else(|| BuildError::missing_field("aspect"))?,
            duration_seconds: self.duration_seconds,
            image_media_id: self.image_media_id,
            prompt: self
                .prompt
                .ok_or_else(|| BuildError::missing_field("prompt"))?,
        })
    }
}
