pub use crate::prelude::*;

/// A queue's coming slots, and the slot a post added now would take. It is advice: the slot is decided when a post is added.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, Hash)]
pub struct QueuePreview {
    /// The slot a post added now would take, in UTC (ISO 8601), which may come after `slots`. Null when there is none, and `noRoom` says why.
    #[serde(rename = "nextFree")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    #[serde(with = "crate::core::flexible_datetime::offset::option")]
    pub next_free: Option<DateTime<FixedOffset>>,
    /// Why no slot is free: the queue has no slot (`noSlots`), or every slot of the coming year is taken (`full`). Null when one is.
    #[serde(rename = "noRoom")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub no_room: Option<QueueNoRoom>,
    /// The queue's next slots after now, in order.
    #[serde(default)]
    pub slots: Vec<PreviewSlot>,
}

impl QueuePreview {
    pub fn builder() -> QueuePreviewBuilder {
        <QueuePreviewBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct QueuePreviewBuilder {
    next_free: Option<DateTime<FixedOffset>>,
    no_room: Option<QueueNoRoom>,
    slots: Option<Vec<PreviewSlot>>,
}

impl QueuePreviewBuilder {
    pub fn next_free(mut self, value: DateTime<FixedOffset>) -> Self {
        self.next_free = Some(value);
        self
    }

    pub fn no_room(mut self, value: QueueNoRoom) -> Self {
        self.no_room = Some(value);
        self
    }

    pub fn slots(mut self, value: Vec<PreviewSlot>) -> Self {
        self.slots = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`QueuePreview`].
    /// This method will fail if any of the following fields are not set:
    /// - [`slots`](QueuePreviewBuilder::slots)
    pub fn build(self) -> Result<QueuePreview, BuildError> {
        Ok(QueuePreview {
            next_free: self.next_free,
            no_room: self.no_room,
            slots: self
                .slots
                .ok_or_else(|| BuildError::missing_field("slots"))?,
        })
    }
}
