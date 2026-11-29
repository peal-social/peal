using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ConnectChannel
{
    /// <summary>
    /// The platform of the account, one of `platforms` in `channels.platforms`.
    /// </summary>
    [JsonIgnore]
    public required Platform Platform { get; set; }

    /// <summary>
    /// The way in, on the platforms that have several. On Instagram: Instagram Login, Facebook Login or Meta's Unified login. On LinkedIn: the member's profile or the pages they administer. Left out, the server's first way for the platform (`instagramConnections`, `linkedinConnections` in `channels.platforms`). Ignored on other platforms.
    /// </summary>
    [JsonPropertyName("connection")]
    public ChannelConnection? Connection { get; set; }

    /// <summary>
    /// Bluesky: the account's handle, such as "harbour.bsky.social", its DID, or its server's address, so the sign-in page knows it. 256 characters at most.
    /// </summary>
    [JsonPropertyName("handle")]
    public string? Handle { get; set; }

    /// <summary>
    /// Mastodon: the instance the account lives on, as "mastodon.example" or "https://mastodon.example". 256 characters at most.
    /// </summary>
    [JsonPropertyName("instance")]
    public string? Instance { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
