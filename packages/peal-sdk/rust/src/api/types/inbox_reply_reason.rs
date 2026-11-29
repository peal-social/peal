pub use crate::prelude::*;

/// Why a reply failed, or why its outcome is unknown. Failed, and nothing is on the platform: `channelUnavailable` (the channel was disconnected or turned off), `reconnectNeeded` (the platform refuses its token), `rateLimited`, `platformUnavailable`, `commentGone` (the comment is no longer there), `refused` (the platform refused the reply), `notSent` (a member found an unconfirmed reply never went out), `tooLong` (the platform refused the reply as too long, past a limit it does not state). Unconfirmed: `noResponse` (the request left and no answer came), `interrupted` (the server stopped during the call, and the platform could not say afterwards), `adapterFailure` (a fault in Peal after the request may have left).
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum InboxReplyReason {
    ChannelUnavailable,
    ReconnectNeeded,
    RateLimited,
    PlatformUnavailable,
    CommentGone,
    Refused,
    NotSent,
    TooLong,
    NoResponse,
    Interrupted,
    AdapterFailure,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for InboxReplyReason {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::ChannelUnavailable => serializer.serialize_str("channelUnavailable"),
            Self::ReconnectNeeded => serializer.serialize_str("reconnectNeeded"),
            Self::RateLimited => serializer.serialize_str("rateLimited"),
            Self::PlatformUnavailable => serializer.serialize_str("platformUnavailable"),
            Self::CommentGone => serializer.serialize_str("commentGone"),
            Self::Refused => serializer.serialize_str("refused"),
            Self::NotSent => serializer.serialize_str("notSent"),
            Self::TooLong => serializer.serialize_str("tooLong"),
            Self::NoResponse => serializer.serialize_str("noResponse"),
            Self::Interrupted => serializer.serialize_str("interrupted"),
            Self::AdapterFailure => serializer.serialize_str("adapterFailure"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for InboxReplyReason {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "channelUnavailable" => Ok(Self::ChannelUnavailable),
            "reconnectNeeded" => Ok(Self::ReconnectNeeded),
            "rateLimited" => Ok(Self::RateLimited),
            "platformUnavailable" => Ok(Self::PlatformUnavailable),
            "commentGone" => Ok(Self::CommentGone),
            "refused" => Ok(Self::Refused),
            "notSent" => Ok(Self::NotSent),
            "tooLong" => Ok(Self::TooLong),
            "noResponse" => Ok(Self::NoResponse),
            "interrupted" => Ok(Self::Interrupted),
            "adapterFailure" => Ok(Self::AdapterFailure),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for InboxReplyReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::ChannelUnavailable => write!(f, "channelUnavailable"),
            Self::ReconnectNeeded => write!(f, "reconnectNeeded"),
            Self::RateLimited => write!(f, "rateLimited"),
            Self::PlatformUnavailable => write!(f, "platformUnavailable"),
            Self::CommentGone => write!(f, "commentGone"),
            Self::Refused => write!(f, "refused"),
            Self::NotSent => write!(f, "notSent"),
            Self::TooLong => write!(f, "tooLong"),
            Self::NoResponse => write!(f, "noResponse"),
            Self::Interrupted => write!(f, "interrupted"),
            Self::AdapterFailure => write!(f, "adapterFailure"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
