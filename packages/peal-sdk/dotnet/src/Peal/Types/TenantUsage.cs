using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// One workspace of a partner's usage report, its home workspace or one it owns for a customer, and what it used over the period.
/// </summary>
[Serializable]
public record TenantUsage : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The images the writing assistant made with the server's model over the period, on a server that bills (0 elsewhere).
    /// </summary>
    [JsonPropertyName("assistantImages")]
    public required int AssistantImages { get; set; }

    /// <summary>
    /// The requests sent to the writing assistant over the period, as the daily snapshots copied them.
    /// </summary>
    [JsonPropertyName("assistantRequests")]
    public required int AssistantRequests { get; set; }

    /// <summary>
    /// The period's posts, by platform.
    /// </summary>
    [JsonPropertyName("byPlatform")]
    public IEnumerable<PlatformPosts> ByPlatform { get; set; } = new List<PlatformPosts>();

    /// <summary>
    /// The period's days' `channels` added up, the days without a snapshot left out.
    /// </summary>
    [JsonPropertyName("channelDays")]
    public required long ChannelDays { get; set; }

    /// <summary>
    /// The channels the workspace itself has connected now.
    /// </summary>
    [JsonPropertyName("channels")]
    public required int Channels { get; set; }

    /// <summary>
    /// How many days `channelDays` counts.
    /// </summary>
    [JsonPropertyName("daysCounted")]
    public required int DaysCounted { get; set; }

    /// <summary>
    /// The managed ads counted active over the period, on a server that bills (0 elsewhere): each ad counts once in a calendar month, on the day a sync first saw it delivering or in review.
    /// </summary>
    [JsonPropertyName("managedAds")]
    public required int ManagedAds { get; set; }

    /// <summary>
    /// The partner's own id for its customer. Null for the home workspace and a workspace given none.
    /// </summary>
    [JsonPropertyName("externalId")]
    public string? ExternalId { get; set; }

    /// <summary>
    /// Whether this is the partner's home workspace, whose plan the others share.
    /// </summary>
    [JsonPropertyName("home")]
    public required bool Home { get; set; }

    /// <summary>
    /// The bytes of media stored, as the period's latest snapshot found them. Null when no day of the period has one.
    /// </summary>
    [JsonPropertyName("mediaStorage")]
    public long? MediaStorage { get; set; }

    /// <summary>
    /// The posts of each calendar month (UTC) the period touches, whole, on each platform that bills the server per post.
    /// </summary>
    [JsonPropertyName("meteredPosts")]
    public IEnumerable<MeteredPosts> MeteredPosts { get; set; } = new List<MeteredPosts>();

    /// <summary>
    /// The workspace's name.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <summary>
    /// The inbox messages sent over the period, comment replies included, on a server that bills (0 elsewhere).
    /// </summary>
    [JsonPropertyName("outboundMessages")]
    public required int OutboundMessages { get; set; }

    /// <summary>
    /// The posts that went out over the period, one per channel.
    /// </summary>
    [JsonPropertyName("publishedPosts")]
    public required int PublishedPosts { get; set; }

    /// <summary>
    /// The workspace's id.
    /// </summary>
    [JsonPropertyName("workspaceId")]
    public required string WorkspaceId { get; set; }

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
