pub use crate::prelude::*;

/// What a plan limits. `channels`: channels connected; `members`: members, pending invitations counted when inviting; `scheduledPosts`: posts going out in a calendar month (UTC); `assistantRequests`: writing assistant requests in a day (UTC); `mediaStorage`: the bytes of media stored, uploads in progress included.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum PlanLimit {
    Channels,
    Members,
    ScheduledPosts,
    AssistantRequests,
    MediaStorage,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for PlanLimit {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Channels => serializer.serialize_str("channels"),
            Self::Members => serializer.serialize_str("members"),
            Self::ScheduledPosts => serializer.serialize_str("scheduledPosts"),
            Self::AssistantRequests => serializer.serialize_str("assistantRequests"),
            Self::MediaStorage => serializer.serialize_str("mediaStorage"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for PlanLimit {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "channels" => Ok(Self::Channels),
            "members" => Ok(Self::Members),
            "scheduledPosts" => Ok(Self::ScheduledPosts),
            "assistantRequests" => Ok(Self::AssistantRequests),
            "mediaStorage" => Ok(Self::MediaStorage),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for PlanLimit {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Channels => write!(f, "channels"),
            Self::Members => write!(f, "members"),
            Self::ScheduledPosts => write!(f, "scheduledPosts"),
            Self::AssistantRequests => write!(f, "assistantRequests"),
            Self::MediaStorage => write!(f, "mediaStorage"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
