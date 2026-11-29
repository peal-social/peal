pub use crate::prelude::*;

/// What a range's posts gained on one of its days: likes, reposts, replies and quotes. A count can go down, when people take a like back.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct EngagementDay {
    /// The day, on the range's calendar.
    #[serde(default)]
    pub date: CalendarDay,
    /// The likes the range's posts gained that day; negative when more were taken back.
    #[serde(default)]
    pub likes: i64,
    /// The quotes the range's posts gained that day; negative when more were taken back.
    #[serde(default)]
    pub quotes: i64,
    /// The replies the range's posts gained that day; negative when more were taken back.
    #[serde(default)]
    pub replies: i64,
    /// The reposts the range's posts gained that day; negative when more were taken back.
    #[serde(default)]
    pub reposts: i64,
}

impl EngagementDay {
    pub fn builder() -> EngagementDayBuilder {
        <EngagementDayBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct EngagementDayBuilder {
    date: Option<CalendarDay>,
    likes: Option<i64>,
    quotes: Option<i64>,
    replies: Option<i64>,
    reposts: Option<i64>,
}

impl EngagementDayBuilder {
    pub fn date(mut self, value: CalendarDay) -> Self {
        self.date = Some(value);
        self
    }

    pub fn likes(mut self, value: i64) -> Self {
        self.likes = Some(value);
        self
    }

    pub fn quotes(mut self, value: i64) -> Self {
        self.quotes = Some(value);
        self
    }

    pub fn replies(mut self, value: i64) -> Self {
        self.replies = Some(value);
        self
    }

    pub fn reposts(mut self, value: i64) -> Self {
        self.reposts = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`EngagementDay`].
    /// This method will fail if any of the following fields are not set:
    /// - [`date`](EngagementDayBuilder::date)
    /// - [`likes`](EngagementDayBuilder::likes)
    /// - [`quotes`](EngagementDayBuilder::quotes)
    /// - [`replies`](EngagementDayBuilder::replies)
    /// - [`reposts`](EngagementDayBuilder::reposts)
    pub fn build(self) -> Result<EngagementDay, BuildError> {
        Ok(EngagementDay {
            date: self.date.ok_or_else(|| BuildError::missing_field("date"))?,
            likes: self
                .likes
                .ok_or_else(|| BuildError::missing_field("likes"))?,
            quotes: self
                .quotes
                .ok_or_else(|| BuildError::missing_field("quotes"))?,
            replies: self
                .replies
                .ok_or_else(|| BuildError::missing_field("replies"))?,
            reposts: self
                .reposts
                .ok_or_else(|| BuildError::missing_field("reposts"))?,
        })
    }
}
