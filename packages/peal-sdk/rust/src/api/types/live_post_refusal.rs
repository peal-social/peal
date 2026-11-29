pub use crate::prelude::*;

/// Why a post cannot be changed on a channel now. `notPublished`: it is not live there (still sending, failed, waiting to be checked, cancelled). `alreadyRemoved`: Peal deleted it from the platform already. `noPlatformId`: Peal has no id for it or one of its parts, as for a post a member confirmed by hand, or an edit names a part that is not live there. `notSupported`: the platform has no call for it, or Peal lacks the permission (the platform's capabilities say which, `livePost`). `changeInProgress`: another change of the post on that channel is pending. `channelUnavailable`: the channel is disconnected, turned off, or must be reconnected. `boostRunning`: a boost that is not over shows the post; stop it first. `approvalRequired`: your posts need an approval, and an edit would put text nobody approved out at once; an approver makes it. `deletionWindowPassed`: the platform deletes a post only for a time after it went out (Telegram: 48 hours), and that time has passed; delete it in the platform's app.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum LivePostRefusal {
    NotPublished,
    AlreadyRemoved,
    NoPlatformId,
    NotSupported,
    ChangeInProgress,
    ChannelUnavailable,
    BoostRunning,
    ApprovalRequired,
    DeletionWindowPassed,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for LivePostRefusal {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::NotPublished => serializer.serialize_str("notPublished"),
            Self::AlreadyRemoved => serializer.serialize_str("alreadyRemoved"),
            Self::NoPlatformId => serializer.serialize_str("noPlatformId"),
            Self::NotSupported => serializer.serialize_str("notSupported"),
            Self::ChangeInProgress => serializer.serialize_str("changeInProgress"),
            Self::ChannelUnavailable => serializer.serialize_str("channelUnavailable"),
            Self::BoostRunning => serializer.serialize_str("boostRunning"),
            Self::ApprovalRequired => serializer.serialize_str("approvalRequired"),
            Self::DeletionWindowPassed => serializer.serialize_str("deletionWindowPassed"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for LivePostRefusal {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "notPublished" => Ok(Self::NotPublished),
            "alreadyRemoved" => Ok(Self::AlreadyRemoved),
            "noPlatformId" => Ok(Self::NoPlatformId),
            "notSupported" => Ok(Self::NotSupported),
            "changeInProgress" => Ok(Self::ChangeInProgress),
            "channelUnavailable" => Ok(Self::ChannelUnavailable),
            "boostRunning" => Ok(Self::BoostRunning),
            "approvalRequired" => Ok(Self::ApprovalRequired),
            "deletionWindowPassed" => Ok(Self::DeletionWindowPassed),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for LivePostRefusal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotPublished => write!(f, "notPublished"),
            Self::AlreadyRemoved => write!(f, "alreadyRemoved"),
            Self::NoPlatformId => write!(f, "noPlatformId"),
            Self::NotSupported => write!(f, "notSupported"),
            Self::ChangeInProgress => write!(f, "changeInProgress"),
            Self::ChannelUnavailable => write!(f, "channelUnavailable"),
            Self::BoostRunning => write!(f, "boostRunning"),
            Self::ApprovalRequired => write!(f, "approvalRequired"),
            Self::DeletionWindowPassed => write!(f, "deletionWindowPassed"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
