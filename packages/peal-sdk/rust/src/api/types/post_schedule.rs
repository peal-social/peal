pub use crate::prelude::*;

/// When a post goes out: the instant, and the IANA time zone it was chosen in.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct PostSchedule {
    /// When the post goes out, in UTC (ISO 8601). Sent to move a post, a time less than a minute ago publishes now.
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset")]
    pub at: DateTime<FixedOffset>,
    /// The IANA time zone the time was chosen in, such as `Europe/Paris`, which calendars show the post in. An offset such as `+01:00` is refused.
    #[serde(rename = "timeZone")]
    #[serde(default)]
    pub time_zone: String,
}

impl PostSchedule {
    pub fn builder() -> PostScheduleBuilder {
        <PostScheduleBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PostScheduleBuilder {
    at: Option<DateTime<FixedOffset>>,
    time_zone: Option<String>,
}

impl PostScheduleBuilder {
    pub fn at(mut self, value: DateTime<FixedOffset>) -> Self {
        self.at = Some(value);
        self
    }

    pub fn time_zone(mut self, value: impl Into<String>) -> Self {
        self.time_zone = Some(value.into());
        self
    }

    /// Consumes the builder and constructs a [`PostSchedule`].
    /// This method will fail if any of the following fields are not set:
    /// - [`at`](PostScheduleBuilder::at)
    /// - [`time_zone`](PostScheduleBuilder::time_zone)
    pub fn build(self) -> Result<PostSchedule, BuildError> {
        Ok(PostSchedule {
            at: self.at.ok_or_else(|| BuildError::missing_field("at"))?,
            time_zone: self
                .time_zone
                .ok_or_else(|| BuildError::missing_field("time_zone"))?,
        })
    }
}
