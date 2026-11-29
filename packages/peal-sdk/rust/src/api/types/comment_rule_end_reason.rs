pub use crate::prelude::*;

/// Why a comment rule ended. `stopped`: a member stopped it. `starterGone`: whoever started it can no longer answer comments. `channelGone`: its channel was disconnected.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum CommentRuleEndReason {
    Stopped,
    StarterGone,
    ChannelGone,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for CommentRuleEndReason {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Stopped => serializer.serialize_str("stopped"),
            Self::StarterGone => serializer.serialize_str("starterGone"),
            Self::ChannelGone => serializer.serialize_str("channelGone"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for CommentRuleEndReason {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "stopped" => Ok(Self::Stopped),
            "starterGone" => Ok(Self::StarterGone),
            "channelGone" => Ok(Self::ChannelGone),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for CommentRuleEndReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Stopped => write!(f, "stopped"),
            Self::StarterGone => write!(f, "starterGone"),
            Self::ChannelGone => write!(f, "channelGone"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
