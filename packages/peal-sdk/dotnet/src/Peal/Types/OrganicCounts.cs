using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A post's organic counts on one channel, as analytics last read them.
/// </summary>
[Serializable]
public record OrganicCounts : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The id of the channel the post went out on.
    /// </summary>
    [JsonPropertyName("channelId")]
    public required string ChannelId { get; set; }

    /// <summary>
    /// How many times the post was shown, as last read; null where the platform tells none, which is not zero.
    /// </summary>
    [JsonPropertyName("impressions")]
    public int? Impressions { get; set; }

    /// <summary>
    /// The post's likes, as last read; null where the platform tells none, which is not zero.
    /// </summary>
    [JsonPropertyName("likes")]
    public int? Likes { get; set; }

    /// <summary>
    /// When analytics last read the counts, in UTC (ISO 8601). Null before the first read, or where the platform's counts are not read: the counts are then null too.
    /// </summary>
    [JsonPropertyName("readAt")]
    public DateTime? ReadAt { get; set; }

    /// <summary>
    /// The post's replies, as last read; null where the platform tells none, which is not zero.
    /// </summary>
    [JsonPropertyName("replies")]
    public int? Replies { get; set; }

    /// <summary>
    /// The post's reposts, as last read; null where the platform tells none, which is not zero.
    /// </summary>
    [JsonPropertyName("reposts")]
    public int? Reposts { get; set; }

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
