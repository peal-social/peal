pub use crate::prelude::*;

/// Why a private reply failed, or why its outcome is not known. Failed, and the person received nothing: `channelUnavailable`, `reconnectNeeded`, `rateLimited`, `platformUnavailable`, `commentGone` (the platform no longer takes the comment for a private reply), `alreadyAnswered` (the platform says the comment had its one private reply, sent from elsewhere), `refused` (the person takes no message from the account, the Page's messages are off, or the app may not write to them yet), `windowClosed` (the platform's seven days had passed), `notSent` (its outcome was unknown, and a member found it never went out). Unconfirmed, until a member checks: `noResponse`, `interrupted`, `adapterFailure`.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum InboxPrivateReplyReason {
    ChannelUnavailable,
    ReconnectNeeded,
    RateLimited,
    PlatformUnavailable,
    CommentGone,
    AlreadyAnswered,
    Refused,
    WindowClosed,
    NotSent,
    NoResponse,
    Interrupted,
    AdapterFailure,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for InboxPrivateReplyReason {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::ChannelUnavailable => serializer.serialize_str("channelUnavailable"),
            Self::ReconnectNeeded => serializer.serialize_str("reconnectNeeded"),
            Self::RateLimited => serializer.serialize_str("rateLimited"),
            Self::PlatformUnavailable => serializer.serialize_str("platformUnavailable"),
            Self::CommentGone => serializer.serialize_str("commentGone"),
            Self::AlreadyAnswered => serializer.serialize_str("alreadyAnswered"),
            Self::Refused => serializer.serialize_str("refused"),
            Self::WindowClosed => serializer.serialize_str("windowClosed"),
            Self::NotSent => serializer.serialize_str("notSent"),
            Self::NoResponse => serializer.serialize_str("noResponse"),
            Self::Interrupted => serializer.serialize_str("interrupted"),
            Self::AdapterFailure => serializer.serialize_str("adapterFailure"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for InboxPrivateReplyReason {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "channelUnavailable" => Ok(Self::ChannelUnavailable),
            "reconnectNeeded" => Ok(Self::ReconnectNeeded),
            "rateLimited" => Ok(Self::RateLimited),
            "platformUnavailable" => Ok(Self::PlatformUnavailable),
            "commentGone" => Ok(Self::CommentGone),
            "alreadyAnswered" => Ok(Self::AlreadyAnswered),
            "refused" => Ok(Self::Refused),
            "windowClosed" => Ok(Self::WindowClosed),
            "notSent" => Ok(Self::NotSent),
            "noResponse" => Ok(Self::NoResponse),
            "interrupted" => Ok(Self::Interrupted),
            "adapterFailure" => Ok(Self::AdapterFailure),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for InboxPrivateReplyReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::ChannelUnavailable => write!(f, "channelUnavailable"),
            Self::ReconnectNeeded => write!(f, "reconnectNeeded"),
            Self::RateLimited => write!(f, "rateLimited"),
            Self::PlatformUnavailable => write!(f, "platformUnavailable"),
            Self::CommentGone => write!(f, "commentGone"),
            Self::AlreadyAnswered => write!(f, "alreadyAnswered"),
            Self::Refused => write!(f, "refused"),
            Self::WindowClosed => write!(f, "windowClosed"),
            Self::NotSent => write!(f, "notSent"),
            Self::NoResponse => write!(f, "noResponse"),
            Self::Interrupted => write!(f, "interrupted"),
            Self::AdapterFailure => write!(f, "adapterFailure"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
