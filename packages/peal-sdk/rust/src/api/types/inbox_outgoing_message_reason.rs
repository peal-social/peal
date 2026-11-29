pub use crate::prelude::*;

/// Why a message failed, or why its outcome is not known. Failed, and nothing of it is on the platform: `channelUnavailable`, `reconnectNeeded`, `rateLimited`, `platformUnavailable`, `conversationGone`, `refused` (the person takes no messages from the account, the conversation is locked, or the text is not allowed), `notSent` (its outcome was unknown, and a member found it never went out), `windowClosed` (the platform takes answers only for a time after the person last wrote, 24 hours on Messenger and Instagram, 7 days for a member's own answer with Meta's Human Agent tag, and it had passed), `humanAgentNotGranted` (Meta refused a member's answer with its Human Agent tag, as the server's app does not hold that feature). Unconfirmed, until a member checks the platform: `noResponse`, `interrupted`, `adapterFailure`, `tagRestricted` (Meta answered a tagged answer with its warning that the app's use of message tags is restricted, which may follow a message that went out).
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum InboxOutgoingMessageReason {
    ChannelUnavailable,
    ReconnectNeeded,
    RateLimited,
    PlatformUnavailable,
    ConversationGone,
    Refused,
    NotSent,
    NoResponse,
    Interrupted,
    AdapterFailure,
    WindowClosed,
    HumanAgentNotGranted,
    TagRestricted,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for InboxOutgoingMessageReason {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::ChannelUnavailable => serializer.serialize_str("channelUnavailable"),
            Self::ReconnectNeeded => serializer.serialize_str("reconnectNeeded"),
            Self::RateLimited => serializer.serialize_str("rateLimited"),
            Self::PlatformUnavailable => serializer.serialize_str("platformUnavailable"),
            Self::ConversationGone => serializer.serialize_str("conversationGone"),
            Self::Refused => serializer.serialize_str("refused"),
            Self::NotSent => serializer.serialize_str("notSent"),
            Self::NoResponse => serializer.serialize_str("noResponse"),
            Self::Interrupted => serializer.serialize_str("interrupted"),
            Self::AdapterFailure => serializer.serialize_str("adapterFailure"),
            Self::WindowClosed => serializer.serialize_str("windowClosed"),
            Self::HumanAgentNotGranted => serializer.serialize_str("humanAgentNotGranted"),
            Self::TagRestricted => serializer.serialize_str("tagRestricted"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for InboxOutgoingMessageReason {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "channelUnavailable" => Ok(Self::ChannelUnavailable),
            "reconnectNeeded" => Ok(Self::ReconnectNeeded),
            "rateLimited" => Ok(Self::RateLimited),
            "platformUnavailable" => Ok(Self::PlatformUnavailable),
            "conversationGone" => Ok(Self::ConversationGone),
            "refused" => Ok(Self::Refused),
            "notSent" => Ok(Self::NotSent),
            "noResponse" => Ok(Self::NoResponse),
            "interrupted" => Ok(Self::Interrupted),
            "adapterFailure" => Ok(Self::AdapterFailure),
            "windowClosed" => Ok(Self::WindowClosed),
            "humanAgentNotGranted" => Ok(Self::HumanAgentNotGranted),
            "tagRestricted" => Ok(Self::TagRestricted),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for InboxOutgoingMessageReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::ChannelUnavailable => write!(f, "channelUnavailable"),
            Self::ReconnectNeeded => write!(f, "reconnectNeeded"),
            Self::RateLimited => write!(f, "rateLimited"),
            Self::PlatformUnavailable => write!(f, "platformUnavailable"),
            Self::ConversationGone => write!(f, "conversationGone"),
            Self::Refused => write!(f, "refused"),
            Self::NotSent => write!(f, "notSent"),
            Self::NoResponse => write!(f, "noResponse"),
            Self::Interrupted => write!(f, "interrupted"),
            Self::AdapterFailure => write!(f, "adapterFailure"),
            Self::WindowClosed => write!(f, "windowClosed"),
            Self::HumanAgentNotGranted => write!(f, "humanAgentNotGranted"),
            Self::TagRestricted => write!(f, "tagRestricted"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
