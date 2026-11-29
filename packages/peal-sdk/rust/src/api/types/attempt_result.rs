pub use crate::prelude::*;

/// How one attempt at publishing on a channel ended: `published`; `unconfirmed`, when Peal could not tell; or why it did not go out, as `FailureReason` says. A `rateLimited` or `unavailable` attempt is followed by another unless Peal gave up.
#[non_exhaustive]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum AttemptResult {
    Published,
    Unconfirmed,
    ContentRejected,
    ChannelDisconnected,
    ChannelDisabled,
    MediaRemoved,
    MediaRejected,
    RateLimited,
    TokenExpired,
    Unavailable,
    AppNotAudited,
    QuotaExceeded,
    AppBillingLimit,
    PlanLimit,
    PartsNotSent,
    RepliesNotAllowed,
    PaymentMethodRequired,
    XCeilingReached,
    PaymentFailed,
    PerAccountPricingRequired,
    XThreadCut,
    ForumThreadNameRequired,
    ChatMigrated,
    CannotPost,
    /// This variant is used for forward compatibility.
    /// If the server sends a value not recognized by the current SDK version,
    /// it will be captured here with the raw string value.
    __Unknown(String),
}
impl Serialize for AttemptResult {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Published => serializer.serialize_str("published"),
            Self::Unconfirmed => serializer.serialize_str("unconfirmed"),
            Self::ContentRejected => serializer.serialize_str("contentRejected"),
            Self::ChannelDisconnected => serializer.serialize_str("channelDisconnected"),
            Self::ChannelDisabled => serializer.serialize_str("channelDisabled"),
            Self::MediaRemoved => serializer.serialize_str("mediaRemoved"),
            Self::MediaRejected => serializer.serialize_str("mediaRejected"),
            Self::RateLimited => serializer.serialize_str("rateLimited"),
            Self::TokenExpired => serializer.serialize_str("tokenExpired"),
            Self::Unavailable => serializer.serialize_str("unavailable"),
            Self::AppNotAudited => serializer.serialize_str("appNotAudited"),
            Self::QuotaExceeded => serializer.serialize_str("quotaExceeded"),
            Self::AppBillingLimit => serializer.serialize_str("appBillingLimit"),
            Self::PlanLimit => serializer.serialize_str("planLimit"),
            Self::PartsNotSent => serializer.serialize_str("partsNotSent"),
            Self::RepliesNotAllowed => serializer.serialize_str("repliesNotAllowed"),
            Self::PaymentMethodRequired => serializer.serialize_str("paymentMethodRequired"),
            Self::XCeilingReached => serializer.serialize_str("xCeilingReached"),
            Self::PaymentFailed => serializer.serialize_str("paymentFailed"),
            Self::PerAccountPricingRequired => {
                serializer.serialize_str("perAccountPricingRequired")
            }
            Self::XThreadCut => serializer.serialize_str("xThreadCut"),
            Self::ForumThreadNameRequired => serializer.serialize_str("forumThreadNameRequired"),
            Self::ChatMigrated => serializer.serialize_str("chatMigrated"),
            Self::CannotPost => serializer.serialize_str("cannotPost"),
            Self::__Unknown(val) => serializer.serialize_str(val),
        }
    }
}

impl<'de> Deserialize<'de> for AttemptResult {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        match value.as_str() {
            "published" => Ok(Self::Published),
            "unconfirmed" => Ok(Self::Unconfirmed),
            "contentRejected" => Ok(Self::ContentRejected),
            "channelDisconnected" => Ok(Self::ChannelDisconnected),
            "channelDisabled" => Ok(Self::ChannelDisabled),
            "mediaRemoved" => Ok(Self::MediaRemoved),
            "mediaRejected" => Ok(Self::MediaRejected),
            "rateLimited" => Ok(Self::RateLimited),
            "tokenExpired" => Ok(Self::TokenExpired),
            "unavailable" => Ok(Self::Unavailable),
            "appNotAudited" => Ok(Self::AppNotAudited),
            "quotaExceeded" => Ok(Self::QuotaExceeded),
            "appBillingLimit" => Ok(Self::AppBillingLimit),
            "planLimit" => Ok(Self::PlanLimit),
            "partsNotSent" => Ok(Self::PartsNotSent),
            "repliesNotAllowed" => Ok(Self::RepliesNotAllowed),
            "paymentMethodRequired" => Ok(Self::PaymentMethodRequired),
            "xCeilingReached" => Ok(Self::XCeilingReached),
            "paymentFailed" => Ok(Self::PaymentFailed),
            "perAccountPricingRequired" => Ok(Self::PerAccountPricingRequired),
            "xThreadCut" => Ok(Self::XThreadCut),
            "forumThreadNameRequired" => Ok(Self::ForumThreadNameRequired),
            "chatMigrated" => Ok(Self::ChatMigrated),
            "cannotPost" => Ok(Self::CannotPost),
            _ => Ok(Self::__Unknown(value)),
        }
    }
}

impl fmt::Display for AttemptResult {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Published => write!(f, "published"),
            Self::Unconfirmed => write!(f, "unconfirmed"),
            Self::ContentRejected => write!(f, "contentRejected"),
            Self::ChannelDisconnected => write!(f, "channelDisconnected"),
            Self::ChannelDisabled => write!(f, "channelDisabled"),
            Self::MediaRemoved => write!(f, "mediaRemoved"),
            Self::MediaRejected => write!(f, "mediaRejected"),
            Self::RateLimited => write!(f, "rateLimited"),
            Self::TokenExpired => write!(f, "tokenExpired"),
            Self::Unavailable => write!(f, "unavailable"),
            Self::AppNotAudited => write!(f, "appNotAudited"),
            Self::QuotaExceeded => write!(f, "quotaExceeded"),
            Self::AppBillingLimit => write!(f, "appBillingLimit"),
            Self::PlanLimit => write!(f, "planLimit"),
            Self::PartsNotSent => write!(f, "partsNotSent"),
            Self::RepliesNotAllowed => write!(f, "repliesNotAllowed"),
            Self::PaymentMethodRequired => write!(f, "paymentMethodRequired"),
            Self::XCeilingReached => write!(f, "xCeilingReached"),
            Self::PaymentFailed => write!(f, "paymentFailed"),
            Self::PerAccountPricingRequired => write!(f, "perAccountPricingRequired"),
            Self::XThreadCut => write!(f, "xThreadCut"),
            Self::ForumThreadNameRequired => write!(f, "forumThreadNameRequired"),
            Self::ChatMigrated => write!(f, "chatMigrated"),
            Self::CannotPost => write!(f, "cannotPost"),
            Self::__Unknown(val) => write!(f, "{}", val),
        }
    }
}
