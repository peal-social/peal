pub use crate::prelude::*;

/// Why a reply to a review failed, or why its outcome is not known yet. Failed, and nothing of it is on the platform: `channelUnavailable`, `reconnectNeeded`, `rateLimited`, `platformUnavailable`, `reviewGone` (the review is no longer there), `refused` (the platform refused it: a location not verified, or a text it does not take), `notSent` (its outcome was unknown, and the next read found the location's reply is not it). Unconfirmed, until the next read of the location says: `noResponse`, `interrupted`, `adapterFailure`.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum InboxReviewReplyReason {
    ChannelUnavailable,
    ReconnectNeeded,
    RateLimited,
    PlatformUnavailable,
    ReviewGone,
    Refused,
    NotSent,
    NoResponse,
    Interrupted,
    AdapterFailure,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for InboxReviewReplyReason {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::ChannelUnavailable => serializer.serialize_str("channelUnavailable"),
            Self::ReconnectNeeded => serializer.serialize_str("reconnectNeeded"),
            Self::RateLimited => serializer.serialize_str("rateLimited"),
            Self::PlatformUnavailable => serializer.serialize_str("platformUnavailable"),
            Self::ReviewGone => serializer.serialize_str("reviewGone"),
            Self::Refused => serializer.serialize_str("refused"),
            Self::NotSent => serializer.serialize_str("notSent"),
            Self::NoResponse => serializer.serialize_str("noResponse"),
            Self::Interrupted => serializer.serialize_str("interrupted"),
            Self::AdapterFailure => serializer.serialize_str("adapterFailure"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for InboxReviewReplyReason {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "channelUnavailable" => Ok(Self::ChannelUnavailable),
            "reconnectNeeded" => Ok(Self::ReconnectNeeded),
            "rateLimited" => Ok(Self::RateLimited),
            "platformUnavailable" => Ok(Self::PlatformUnavailable),
            "reviewGone" => Ok(Self::ReviewGone),
            "refused" => Ok(Self::Refused),
            "notSent" => Ok(Self::NotSent),
            "noResponse" => Ok(Self::NoResponse),
            "interrupted" => Ok(Self::Interrupted),
            "adapterFailure" => Ok(Self::AdapterFailure),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for InboxReviewReplyReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::ChannelUnavailable => write!(f, "channelUnavailable"),
            Self::ReconnectNeeded => write!(f, "reconnectNeeded"),
            Self::RateLimited => write!(f, "rateLimited"),
            Self::PlatformUnavailable => write!(f, "platformUnavailable"),
            Self::ReviewGone => write!(f, "reviewGone"),
            Self::Refused => write!(f, "refused"),
            Self::NotSent => write!(f, "notSent"),
            Self::NoResponse => write!(f, "noResponse"),
            Self::Interrupted => write!(f, "interrupted"),
            Self::AdapterFailure => write!(f, "adapterFailure"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
