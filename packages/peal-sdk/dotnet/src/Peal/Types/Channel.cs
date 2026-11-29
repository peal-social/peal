using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// An account or a website connected to the workspace. Its tokens are never shown.
/// </summary>
[Serializable]
public record Channel : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The address of the account's picture, as the platform serves it. Null when there is none.
    /// </summary>
    [JsonPropertyName("avatarUrl")]
    public string? AvatarUrl { get; set; }

    /// <summary>
    /// How an Instagram channel reaches its account (Instagram Login, a Facebook Page or Meta's Unified login), or what a LinkedIn channel posts as (a member's profile or a company page). Null on other platforms.
    /// </summary>
    [JsonPropertyName("connection")]
    public ChannelConnection? Connection { get; set; }

    /// <summary>
    /// The account's name, when the platform shows one besides the handle. Null otherwise.
    /// </summary>
    [JsonPropertyName("displayName")]
    public string? DisplayName { get; set; }

    /// <summary>
    /// The account's handle on its platform. For a WordPress site, its home page's address without the scheme.
    /// </summary>
    [JsonPropertyName("handle")]
    public required string Handle { get; set; }

    /// <summary>
    /// The channel's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// The name the workspace gave the channel, shown in Peal beside the handle and sent to no platform. Null when it gave none.
    /// </summary>
    [JsonPropertyName("label")]
    public string? Label { get; set; }

    /// <summary>
    /// What the channel connects to: a social network, whose channels take posts, or a website, whose channels take articles.
    /// </summary>
    [JsonPropertyName("platform")]
    public required ChannelPlatform Platform { get; set; }

    /// <summary>
    /// Whether the channel posts.
    /// </summary>
    [JsonPropertyName("status")]
    public required ChannelStatus Status { get; set; }

    /// <summary>
    /// When the account's token stops working, in UTC (ISO 8601), for a token the platform does not let Peal renew: reconnect the account before then. Null when the token renews itself or never expires.
    /// </summary>
    [JsonPropertyName("tokenExpiresAt")]
    public DateTime? TokenExpiresAt { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
