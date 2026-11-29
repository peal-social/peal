using global::System.Text.Json.Serialization;
using Peal;
using Peal.Core;

namespace Peal.Channels;

[Serializable]
public record NewConnectLink
{
    /// <summary>
    /// The id of a channel to reconnect, as `channels.list` answers it, instead of connecting a new account: only a sign-in to the channel's own account goes through.
    /// </summary>
    [JsonPropertyName("channelId")]
    public string? ChannelId { get; set; }

    /// <summary>
    /// The way in, on the platforms that have several: for Instagram, Instagram Login or Facebook Login; for LinkedIn, the member's profile or the company pages they manage. Left out, the server's first. With several platforms, it applies to the one it belongs to.
    /// </summary>
    [JsonPropertyName("connection")]
    public ChannelConnection? Connection { get; set; }

    /// <summary>
    /// How long the link works, in hours, from 1 to 720. 168 when left out.
    /// </summary>
    [JsonPropertyName("expiresInHours")]
    public int? ExpiresInHours { get; set; }

    /// <summary>
    /// The language the hosted page opens in. Left out, the visitor's own.
    /// </summary>
    [JsonPropertyName("locale")]
    public ConnectLinkLocale? Locale { get; set; }

    /// <summary>
    /// The platform the link connects. Give it or `platforms`, never both.
    /// </summary>
    [JsonPropertyName("platform")]
    public Platform? Platform { get; set; }

    /// <summary>
    /// Several platforms the link connects, each once, in the order its page offers them. Give it or `platform`, never both; only one with `channelId`.
    /// </summary>
    [JsonPropertyName("platforms")]
    public IEnumerable<Platform>? Platforms { get; set; }

    /// <summary>
    /// Where the hosted page sends people once done, 2048 characters at most. Its origin must be one the workspace's partner account registered.
    /// </summary>
    [JsonPropertyName("returnUrl")]
    public string? ReturnUrl { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
