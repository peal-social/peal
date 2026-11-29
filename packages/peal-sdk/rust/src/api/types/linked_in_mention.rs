pub use crate::prelude::*;

/// A company page a LinkedIn post names. LinkedIn links it where the post's text holds `@` followed by its name.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct LinkedInMention {
    /// The page's full name, exactly as the `linkedinOrganizations` lookup answers it, 200 UTF-16 code units at most.
    #[serde(default)]
    pub name: String,
    /// The page's URN, `urn:li:organization:<id>`, 64 characters at most.
    #[serde(default)]
    pub urn: String,
}

impl LinkedInMention {
    pub fn builder() -> LinkedInMentionBuilder {
        <LinkedInMentionBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct LinkedInMentionBuilder {
    name: Option<String>,
    urn: Option<String>,
}

impl LinkedInMentionBuilder {
    pub fn name(mut self, value: impl Into<String>) -> Self {
        self.name = Some(value.into());
        self
    }

    pub fn urn(mut self, value: impl Into<String>) -> Self {
        self.urn = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`LinkedInMention`].
    /// This method will fail if any of the following fields are not set:
    /// - [`name`](LinkedInMentionBuilder::name)
    /// - [`urn`](LinkedInMentionBuilder::urn)
    pub fn build(self) -> Result<LinkedInMention, BuildError> {
        Ok(LinkedInMention {
            name: self.name.ok_or_else(|| BuildError::missing_field("name"))?,
            urn: self.urn.ok_or_else(|| BuildError::missing_field("urn"))?,
        })
    }
}
