pub use crate::prelude::*;

/// What sending a post would come to, with nothing made: `valid`, and everything that would refuse it, all at once.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct PostValidation {
    /// Whether the post, sent as it is, would wait for an approval, as the workspace asks of this caller: it would be made with the status `awaitingApproval`, and go out only once approved. False when the request gave no time.
    #[serde(rename = "awaitsApproval")]
    #[serde(default)]
    pub awaits_approval: bool,
    /// One preview per channel of the workspace the post names, in the order given.
    #[serde(default)]
    pub channels: Vec<ChannelPreview>,
    /// The channels that already have the same content from another post near its time, which `posts.create` refuses unless told `allowDuplicate`. Empty when the request gave no time, or allowed them.
    #[serde(default)]
    pub duplicates: Vec<DuplicateOnChannel>,
    /// The limit of the plan the post would pass. Null when the plan has room, on a server that does not bill, or when the request gave no time.
    #[serde(rename = "planLimit")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plan_limit: Option<PlanShortfall>,
    /// Why the queue the request adds it to has no slot for it. Left out when it has one, or the request adds it to no queue.
    #[serde(rename = "queueNoRoom")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub queue_no_room: Option<QueueNoRoom>,
    /// The slot of the queue it would take if sent now, in UTC (ISO 8601), at which everything else was checked. Left out when the request adds it to no queue, or the queue has no free slot.
    #[serde(rename = "queueSlot")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub queue_slot: Option<DateTime<FixedOffset>>,
    /// Whether its time can be kept. Null when the request gave no time.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub schedule: Option<ScheduleCheck>,
    /// The ids of the channels it names that are not the workspace's.
    #[serde(rename = "unknownChannels")]
    #[serde(default)]
    pub unknown_channels: Vec<String>,
    /// The ids of the media it shows that are not the workspace's, or not ready.
    #[serde(rename = "unknownMedia")]
    #[serde(default)]
    pub unknown_media: Vec<String>,
    /// True when nothing in this answer refuses the post. It can still be refused later, if a channel is disconnected or the plan's month fills meanwhile.
    #[serde(default)]
    pub valid: bool,
    /// What is wrong with the post whatever the channel: no channel at all, or a text or options for a channel it does not go to.
    #[serde(default)]
    pub violations: Vec<ContentViolation>,
    /// What the post would be made without or meet, such as channels of the sets it names that are no longer connected. Left out when there is nothing to say.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warnings: Option<Vec<PostWarning>>,
}

impl PostValidation {
    pub fn builder() -> PostValidationBuilder {
        <PostValidationBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct PostValidationBuilder {
    awaits_approval: Option<bool>,
    channels: Option<Vec<ChannelPreview>>,
    duplicates: Option<Vec<DuplicateOnChannel>>,
    plan_limit: Option<PlanShortfall>,
    queue_no_room: Option<QueueNoRoom>,
    queue_slot: Option<DateTime<FixedOffset>>,
    schedule: Option<ScheduleCheck>,
    unknown_channels: Option<Vec<String>>,
    unknown_media: Option<Vec<String>>,
    valid: Option<bool>,
    violations: Option<Vec<ContentViolation>>,
    warnings: Option<Vec<PostWarning>>,
}

impl PostValidationBuilder {
    pub fn awaits_approval(mut self, value: bool) -> Self {
        self.awaits_approval = Some(value);
        self
    }

    pub fn channels(mut self, value: Vec<ChannelPreview>) -> Self {
        self.channels = Some(value);
        self
    }

    pub fn duplicates(mut self, value: Vec<DuplicateOnChannel>) -> Self {
        self.duplicates = Some(value);
        self
    }

    pub fn plan_limit(mut self, value: PlanShortfall) -> Self {
        self.plan_limit = Some(value);
        self
    }

    pub fn queue_no_room(mut self, value: QueueNoRoom) -> Self {
        self.queue_no_room = Some(value);
        self
    }

    pub fn queue_slot(mut self, value: DateTime<FixedOffset>) -> Self {
        self.queue_slot = Some(value);
        self
    }

    pub fn schedule(mut self, value: ScheduleCheck) -> Self {
        self.schedule = Some(value);
        self
    }

    pub fn unknown_channels(mut self, value: Vec<String>) -> Self {
        self.unknown_channels = Some(value);
        self
    }

    pub fn unknown_media(mut self, value: Vec<String>) -> Self {
        self.unknown_media = Some(value);
        self
    }

    pub fn valid(mut self, value: bool) -> Self {
        self.valid = Some(value);
        self
    }

    pub fn violations(mut self, value: Vec<ContentViolation>) -> Self {
        self.violations = Some(value);
        self
    }

    pub fn warnings(mut self, value: Vec<PostWarning>) -> Self {
        self.warnings = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`PostValidation`].
    /// This method will fail if any of the following fields are not set:
    /// - [`awaits_approval`](PostValidationBuilder::awaits_approval)
    /// - [`channels`](PostValidationBuilder::channels)
    /// - [`duplicates`](PostValidationBuilder::duplicates)
    /// - [`unknown_channels`](PostValidationBuilder::unknown_channels)
    /// - [`unknown_media`](PostValidationBuilder::unknown_media)
    /// - [`valid`](PostValidationBuilder::valid)
    /// - [`violations`](PostValidationBuilder::violations)
    pub fn build(self) -> Result<PostValidation, BuildError> {
        Ok(PostValidation {
            awaits_approval: self
                .awaits_approval
                .ok_or_else(|| BuildError::missing_field("awaits_approval"))?,
            channels: self
                .channels
                .ok_or_else(|| BuildError::missing_field("channels"))?,
            duplicates: self
                .duplicates
                .ok_or_else(|| BuildError::missing_field("duplicates"))?,
            plan_limit: self.plan_limit,
            queue_no_room: self.queue_no_room,
            queue_slot: self.queue_slot,
            schedule: self.schedule,
            unknown_channels: self
                .unknown_channels
                .ok_or_else(|| BuildError::missing_field("unknown_channels"))?,
            unknown_media: self
                .unknown_media
                .ok_or_else(|| BuildError::missing_field("unknown_media"))?,
            valid: self
                .valid
                .ok_or_else(|| BuildError::missing_field("valid"))?,
            violations: self
                .violations
                .ok_or_else(|| BuildError::missing_field("violations"))?,
            warnings: self.warnings,
        })
    }
}
