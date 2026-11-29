pub use crate::prelude::*;

/// A text a recycling rule's post says in place of the source's: it replaces the first part's text and the texts by channel.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct RecyclingVariant {
    /// The post's texts by channel, in place of the source's. The media, the later parts and the options stay the source's. None when left out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub overrides: Option<Vec<TextOverride>>,
    /// The text the post says in place of the source's first part. 65536 characters at most.
    #[serde(default)]
    pub text: String,
}

impl RecyclingVariant {
    pub fn builder() -> RecyclingVariantBuilder {
        <RecyclingVariantBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct RecyclingVariantBuilder {
    overrides: Option<Vec<TextOverride>>,
    text: Option<String>,
}

impl RecyclingVariantBuilder {
    pub fn overrides(mut self, value: Vec<TextOverride>) -> Self {
        self.overrides = Some(value);
        self
    }

    pub fn text(mut self, value: impl Into<String>) -> Self {
        self.text = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`RecyclingVariant`].
    /// This method will fail if any of the following fields are not set:
    /// - [`text`](RecyclingVariantBuilder::text)
    pub fn build(self) -> Result<RecyclingVariant, BuildError> {
        Ok(RecyclingVariant {
            overrides: self.overrides,
            text: self.text.ok_or_else(|| BuildError::missing_field("text"))?,
        })
    }
}
