pub use crate::prelude::*;

/// A weekday and hour in the reading's time zone: how many of the channel's posts went live in it, and the median of what each was given.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct BestTimesHour {
    /// The hour, from 0 to 23, in the reading's time zone.
    #[serde(default)]
    pub hour: i64,
    /// The median of what each of those posts was given: likes, reposts, replies and quotes together, those the platform gives. Null under 3 posts in the hour, or when the range has too few posts to rank (`enough` false).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub median: Option<BestTimesHourMedian>,
    /// How many of the channel's posts went live in that hour.
    #[serde(default)]
    pub posts: i64,
    /// The weekday, in the reading's time zone.
    pub weekday: Weekday,
}

impl BestTimesHour {
    pub fn builder() -> BestTimesHourBuilder {
        <BestTimesHourBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct BestTimesHourBuilder {
    hour: Option<i64>,
    median: Option<BestTimesHourMedian>,
    posts: Option<i64>,
    weekday: Option<Weekday>,
}

impl BestTimesHourBuilder {
    pub fn hour(mut self, value: i64) -> Self {
        self.hour = Some(value);
        self
    }

    pub fn median(mut self, value: BestTimesHourMedian) -> Self {
        self.median = Some(value);
        self
    }

    pub fn posts(mut self, value: i64) -> Self {
        self.posts = Some(value);
        self
    }

    pub fn weekday(mut self, value: Weekday) -> Self {
        self.weekday = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`BestTimesHour`].
    /// This method will fail if any of the following fields are not set:
    /// - [`hour`](BestTimesHourBuilder::hour)
    /// - [`posts`](BestTimesHourBuilder::posts)
    /// - [`weekday`](BestTimesHourBuilder::weekday)
    pub fn build(self) -> Result<BestTimesHour, BuildError> {
        Ok(BestTimesHour {
            hour: self.hour.ok_or_else(|| BuildError::missing_field("hour"))?,
            median: self.median,
            posts: self
                .posts
                .ok_or_else(|| BuildError::missing_field("posts"))?,
            weekday: self
                .weekday
                .ok_or_else(|| BuildError::missing_field("weekday"))?,
        })
    }
}
