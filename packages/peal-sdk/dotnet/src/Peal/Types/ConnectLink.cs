using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A link that lets whoever owns a social account connect it to the workspace on a hosted page, without a Peal account. Its token is never shown again: only the address answered when it was created holds it.
/// </summary>
[Serializable]
public record ConnectLink : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The id of the channel the link reconnects. Null when it connects a new account.
    /// </summary>
    [JsonPropertyName("channelId")]
    public string? ChannelId { get; set; }

    /// <summary>
    /// The ids of the channels the link connected or reconnected: every one once `completed`, and, for a link of several platforms, those connected so far.
    /// </summary>
    [JsonPropertyName("channelIds")]
    public IEnumerable<string> ChannelIds { get; set; } = new List<string>();

    /// <summary>
    /// The platforms of `platforms` the link connected so far.
    /// </summary>
    [JsonPropertyName("connectedPlatforms")]
    public IEnumerable<Platform> ConnectedPlatforms { get; set; } = new List<Platform>();

    /// <summary>
    /// When the link was used or revoked, in UTC (ISO 8601). Null while it waits, and once it expired.
    /// </summary>
    [JsonPropertyName("completedAt")]
    public DateTime? CompletedAt { get; set; }

    /// <summary>
    /// When the link was created, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// When the link stops working, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("expiresAt")]
    public required DateTime ExpiresAt { get; set; }

    /// <summary>
    /// When the link's last sign-in failed, in UTC (ISO 8601), if one failed since it last worked. Null otherwise.
    /// </summary>
    [JsonPropertyName("failedAt")]
    public DateTime? FailedAt { get; set; }

    /// <summary>
    /// How the link's last sign-in failed, if one failed since it last worked. Null otherwise.
    /// </summary>
    [JsonPropertyName("failure")]
    public HostedConnectFailure? Failure { get; set; }

    /// <summary>
    /// The connect link's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// The first of `platforms`.
    /// </summary>
    [JsonPropertyName("platform")]
    public required Platform Platform { get; set; }

    /// <summary>
    /// Every platform the link connects, each once, in the order its page offers them.
    /// </summary>
    [JsonPropertyName("platforms")]
    public IEnumerable<Platform> Platforms { get; set; } = new List<Platform>();

    /// <summary>
    /// Where the hosted page sends people once done. Null when the link has none.
    /// </summary>
    [JsonPropertyName("returnUrl")]
    public string? ReturnUrl { get; set; }

    /// <summary>
    /// Where the link stands.
    /// </summary>
    [JsonPropertyName("status")]
    public required ConnectLinkStatus Status { get; set; }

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
