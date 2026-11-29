using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A post on one of its channels, and its counts over time.
/// </summary>
[Serializable]
public record TargetMetrics : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The channel's id, as `channels.list` answers it.
    /// </summary>
    [JsonPropertyName("channelId")]
    public required string ChannelId { get; set; }

    /// <summary>
    /// Whether its counts are still read: every hour for 48 hours after it went live, then every day until it is 30 days old.
    /// </summary>
    [JsonPropertyName("collecting")]
    public required bool Collecting { get; set; }

    /// <summary>
    /// When its counts were read last, in UTC (ISO 8601); null when they were not read yet.
    /// </summary>
    [JsonPropertyName("lastCollectedAt")]
    public DateTime? LastCollectedAt { get; set; }

    /// <summary>
    /// Its counts as read last; null when they were not read yet.
    /// </summary>
    [JsonPropertyName("latest")]
    public PostMetrics? Latest { get; set; }

    /// <summary>
    /// The post's address on the platform; null when the platform gave none.
    /// </summary>
    [JsonPropertyName("permalink")]
    public string? Permalink { get; set; }

    /// <summary>
    /// When the post went live on the channel, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("publishedAt")]
    public required DateTime PublishedAt { get; set; }

    /// <summary>
    /// Every reading of its counts, oldest first.
    /// </summary>
    [JsonPropertyName("snapshots")]
    public IEnumerable<MetricsSnapshot> Snapshots { get; set; } = new List<MetricsSnapshot>();

    /// <summary>
    /// The id of the post's target on the channel, as the post lists it in `targets`.
    /// </summary>
    [JsonPropertyName("targetId")]
    public required string TargetId { get; set; }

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
