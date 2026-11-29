using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record StartSiteSignIn
{
    /// <summary>
    /// The website's platform: `wordpressCom`.
    /// </summary>
    [JsonIgnore]
    public required OAuthSitePlatform Platform { get; set; }

    /// <summary>
    /// The id of the channel to reconnect, as `channels.list` answers it. The sign-in must reach that channel's site again. Left out, the sign-in connects a new site.
    /// </summary>
    [JsonPropertyName("channelId")]
    public string? ChannelId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
