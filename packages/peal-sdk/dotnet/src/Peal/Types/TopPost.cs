using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// One of a range's posts that people did the most with, on one channel.
/// </summary>
[Serializable]
public record TopPost : IJsonOnDeserialized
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
    /// Likes, reposts, replies and quotes together.
    /// </summary>
    [JsonPropertyName("engagement")]
    public required int Engagement { get; set; }

    /// <summary>
    /// The post's latest counts on the channel.
    /// </summary>
    [JsonPropertyName("metrics")]
    public required PostMetrics Metrics { get; set; }

    /// <summary>
    /// The post's address on the platform; null when the platform gave none.
    /// </summary>
    [JsonPropertyName("permalink")]
    public string? Permalink { get; set; }

    /// <summary>
    /// The post's id.
    /// </summary>
    [JsonPropertyName("postId")]
    public required string PostId { get; set; }

    /// <summary>
    /// When the post went live on the channel, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("publishedAt")]
    public required DateTime PublishedAt { get; set; }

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
