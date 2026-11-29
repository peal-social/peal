pub use crate::prelude::*;

/// A selection of the workspace's channels kept under a name, with the options posts take on some of them. A post names it in `channelSets` instead of listing its channels.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct ChannelSet {
    /// The ids of the set's channels as saved, in the order chosen.
    #[serde(rename = "channelIds")]
    #[serde(default)]
    pub channel_ids: Vec<String>,
    /// When the set was created, in UTC (ISO 8601).
    #[serde(rename = "createdAt")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub created_at: DateTime<FixedOffset>,
    /// The channel set's id.
    #[serde(default)]
    pub id: String,
    /// The set's name. No other set of the workspace has it, whatever its case.
    #[serde(default)]
    pub name: String,
    /// The options posts made with the set take on some of its channels, where the post gives none.
    #[serde(default)]
    pub options: Vec<ChannelOptions>,
    /// Those of `channelIds` disconnected since: a post made with the set skips them, and says so in its `warnings`.
    #[serde(rename = "unavailableChannelIds")]
    #[serde(default)]
    pub unavailable_channel_ids: Vec<String>,
}

impl ChannelSet {
    pub fn builder() -> ChannelSetBuilder {
        <ChannelSetBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ChannelSetBuilder {
    channel_ids: Option<Vec<String>>,
    created_at: Option<DateTime<FixedOffset>>,
    id: Option<String>,
    name: Option<String>,
    options: Option<Vec<ChannelOptions>>,
    unavailable_channel_ids: Option<Vec<String>>,
}

impl ChannelSetBuilder {
    pub fn channel_ids(mut self, value: Vec<String>) -> Self {
        self.channel_ids = Some(value);
        self
    }

    pub fn created_at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.created_at = Some(value);
        self
    }

    pub fn id(mut self, value: impl Into<String>) -> Self {
        self.id = Some(value.into());
        self
    }

    pub fn name(mut self, value: impl Into<String>) -> Self {
        self.name = Some(value.into());
        self
    }

    pub fn options(mut self, value: Vec<ChannelOptions>) -> Self {
        self.options = Some(value);
        self
    }

    pub fn unavailable_channel_ids(mut self, value: Vec<String>) -> Self {
        self.unavailable_channel_ids = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`ChannelSet`].
    /// This method will fail if any of the following fields are not set:
    /// - [`channel_ids`](ChannelSetBuilder::channel_ids)
    /// - [`created_at`](ChannelSetBuilder::created_at)
    /// - [`id`](ChannelSetBuilder::id)
    /// - [`name`](ChannelSetBuilder::name)
    /// - [`options`](ChannelSetBuilder::options)
    /// - [`unavailable_channel_ids`](ChannelSetBuilder::unavailable_channel_ids)
    pub fn build(self) -> Result<ChannelSet, BuildError> {
        Ok(ChannelSet {
            channel_ids: self
                .channel_ids
                .ok_or_else(|| BuildError::missing_field("channel_ids"))?,
            created_at: self
                .created_at
                .ok_or_else(|| BuildError::missing_field("created_at"))?,
            id: self.id.ok_or_else(|| BuildError::missing_field("id"))?,
            name: self.name.ok_or_else(|| BuildError::missing_field("name"))?,
            options: self
                .options
                .ok_or_else(|| BuildError::missing_field("options"))?,
            unavailable_channel_ids: self
                .unavailable_channel_ids
                .ok_or_else(|| BuildError::missing_field("unavailable_channel_ids"))?,
        })
    }
}
