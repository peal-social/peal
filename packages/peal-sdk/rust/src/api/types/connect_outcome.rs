pub use crate::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "_tag")]
#[non_exhaustive]
pub enum ConnectOutcome {
    #[serde(rename = "connected")]
    #[non_exhaustive]
    Connected { channel: Channel },

    #[serde(rename = "choose")]
    #[non_exhaustive]
    Choose {
        #[serde(default)]
        accounts: Vec<ChoosableAccount>,
        #[serde(skip_serializing_if = "Option::is_none")]
        connection: Option<ChannelConnection>,
        #[serde(rename = "expiresAt")]
        #[serde(default)]
        #[serde(with = "crate::core::flexible_datetime::offset")]
        expires_at: DateTime<FixedOffset>,
        #[serde(default)]
        selection: String,
    },

    /// Catch-all variant for unrecognized discriminant values.
    /// If the server sends a discriminant not recognized by the current SDK
    /// version, the raw payload is captured here so callers can still inspect it.
    #[serde(untagged)]
    __Unknown(serde_json::Value),
}

impl ConnectOutcome {
    pub fn connected(channel: Channel) -> Self {
        Self::Connected { channel }
    }

    pub fn choose(
        accounts: Vec<ChoosableAccount>,
        expires_at: DateTime<FixedOffset>,
        selection: String,
    ) -> Self {
        Self::Choose {
            accounts,
            connection: None,
            expires_at,
            selection,
        }
    }

    pub fn choose_with_connection(
        accounts: Vec<ChoosableAccount>,
        connection: ChannelConnection,
        expires_at: DateTime<FixedOffset>,
        selection: String,
    ) -> Self {
        Self::Choose {
            accounts,
            connection: Some(connection),
            expires_at,
            selection,
        }
    }

    pub fn unknown(value: serde_json::Value) -> Self {
        Self::__Unknown(value)
    }
}
