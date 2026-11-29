pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct NewUpload {
    /// What the file shows, for people who cannot see it: the description platforms attach to it. Trimmed, and 2,000 characters at most (AltTextTooLong). It can also be written later.
    #[serde(rename = "altText")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alt_text: Option<String>,
    /// The file's exact size, in bytes: the signed requests take this size only. Images up to 16 MiB, videos up to 1 GiB, documents and audio up to 100 MiB (MediaTooLarge).
    #[serde(rename = "byteSize")]
    #[serde(default)]
    pub byte_size: i64,
    /// The file's content type, one of `MediaContentType`'s (UnsupportedMediaType otherwise). The signed requests take this type only.
    #[serde(rename = "contentType")]
    #[serde(default)]
    pub content_type: String,
    /// What the file is called on the device it comes from, so members find it in the library. Peal keeps its last segment, without any folder, on one line without control characters, and cuts it at 255 characters.
    #[serde(rename = "fileName")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_name: Option<String>,
}

impl NewUpload {
    pub fn builder() -> NewUploadBuilder {
        <NewUploadBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct NewUploadBuilder {
    alt_text: Option<String>,
    byte_size: Option<i64>,
    content_type: Option<String>,
    file_name: Option<String>,
}

impl NewUploadBuilder {
    pub fn alt_text(mut self, value: impl Into<String>) -> Self {
        self.alt_text = Some(value.into());
        self
    }

    pub fn byte_size(mut self, value: i64) -> Self {
        self.byte_size = Some(value);
        self
    }

    pub fn content_type(mut self, value: impl Into<String>) -> Self {
        self.content_type = Some(value.into());
        self
    }

    pub fn file_name(mut self, value: impl Into<String>) -> Self {
        self.file_name = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`NewUpload`].
    /// This method will fail if any of the following fields are not set:
    /// - [`byte_size`](NewUploadBuilder::byte_size)
    /// - [`content_type`](NewUploadBuilder::content_type)
    pub fn build(self) -> Result<NewUpload, BuildError> {
        Ok(NewUpload {
            alt_text: self.alt_text,
            byte_size: self
                .byte_size
                .ok_or_else(|| BuildError::missing_field("byte_size"))?,
            content_type: self
                .content_type
                .ok_or_else(|| BuildError::missing_field("content_type"))?,
            file_name: self.file_name,
        })
    }
}
