pub use crate::prelude::*;

/// A dashboard's numbers for one channel.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct ChannelDashboard {
    /// Followers at the end of the range, and their change over it.
    #[serde(default)]
    pub followers: FollowerChange,
    /// Followers at the end of the range before, and their change over it.
    #[serde(rename = "previousFollowers")]
    #[serde(default)]
    pub previous_followers: FollowerChange,
    /// Whether the range before is still all kept. False when a platform's terms keep its numbers for less than the range before goes back (Pinterest 90 days, LinkedIn pages a year): previousTotals and previousFollowers then miss what was deleted, and no change against them should be shown.
    #[serde(rename = "previousKept")]
    #[serde(default)]
    pub previous_kept: bool,
    /// The totals of the posts published over the range before, of the same length.
    #[serde(rename = "previousTotals")]
    #[serde(default)]
    pub previous_totals: DashboardTotals,
    /// The totals of the posts published over the range.
    #[serde(default)]
    pub totals: DashboardTotals,
    /// The channel's id, as `channels.list` answers it.
    #[serde(rename = "channelId")]
    #[serde(default)]
    pub channel_id: String,
    /// The channel's platform; null for a channel that left the workspace before Peal noted it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub platform: Option<Platform>,
}

impl ChannelDashboard {
    pub fn builder() -> ChannelDashboardBuilder {
        <ChannelDashboardBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct ChannelDashboardBuilder {
    followers: Option<FollowerChange>,
    previous_followers: Option<FollowerChange>,
    previous_kept: Option<bool>,
    previous_totals: Option<DashboardTotals>,
    totals: Option<DashboardTotals>,
    channel_id: Option<String>,
    platform: Option<Platform>,
}

impl ChannelDashboardBuilder {
    pub fn followers(mut self, value: FollowerChange) -> Self {
        self.followers = Some(value);
        self
    }

    pub fn previous_followers(mut self, value: FollowerChange) -> Self {
        self.previous_followers = Some(value);
        self
    }

    pub fn previous_kept(mut self, value: bool) -> Self {
        self.previous_kept = Some(value);
        self
    }

    pub fn previous_totals(mut self, value: DashboardTotals) -> Self {
        self.previous_totals = Some(value);
        self
    }

    pub fn totals(mut self, value: DashboardTotals) -> Self {
        self.totals = Some(value);
        self
    }

    pub fn channel_id(mut self, value: impl Into<String>) -> Self {
        self.channel_id = Some(value.into());
        self
    }

    pub fn platform(mut self, value: Platform) -> Self {
        self.platform = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`ChannelDashboard`].
    /// This method will fail if any of the following fields are not set:
    /// - [`followers`](ChannelDashboardBuilder::followers)
    /// - [`previous_followers`](ChannelDashboardBuilder::previous_followers)
    /// - [`previous_kept`](ChannelDashboardBuilder::previous_kept)
    /// - [`previous_totals`](ChannelDashboardBuilder::previous_totals)
    /// - [`totals`](ChannelDashboardBuilder::totals)
    /// - [`channel_id`](ChannelDashboardBuilder::channel_id)
    pub fn build(self) -> Result<ChannelDashboard, BuildError> {
        Ok(ChannelDashboard {
            followers: self
                .followers
                .ok_or_else(|| BuildError::missing_field("followers"))?,
            previous_followers: self
                .previous_followers
                .ok_or_else(|| BuildError::missing_field("previous_followers"))?,
            previous_kept: self
                .previous_kept
                .ok_or_else(|| BuildError::missing_field("previous_kept"))?,
            previous_totals: self
                .previous_totals
                .ok_or_else(|| BuildError::missing_field("previous_totals"))?,
            totals: self
                .totals
                .ok_or_else(|| BuildError::missing_field("totals"))?,
            channel_id: self
                .channel_id
                .ok_or_else(|| BuildError::missing_field("channel_id"))?,
            platform: self.platform,
        })
    }
}
