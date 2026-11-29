using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The latest counts of a range's posts on one channel, added up.
/// </summary>
[Serializable]
public record ChannelMetrics : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The posts' impressions, added up; null when no post had any.
    /// </summary>
    [JsonPropertyName("impressions")]
    public int? Impressions { get; set; }

    /// <summary>
    /// The posts' likes, added up.
    /// </summary>
    [JsonPropertyName("likes")]
    public required int Likes { get; set; }

    /// <summary>
    /// How many posts went live, counting each channel a post went out on.
    /// </summary>
    [JsonPropertyName("posts")]
    public required int Posts { get; set; }

    /// <summary>
    /// The posts' quotes, added up; null when no post had any.
    /// </summary>
    [JsonPropertyName("quotes")]
    public int? Quotes { get; set; }

    /// <summary>
    /// The posts' replies, added up.
    /// </summary>
    [JsonPropertyName("replies")]
    public required int Replies { get; set; }

    /// <summary>
    /// The posts' reposts, added up.
    /// </summary>
    [JsonPropertyName("reposts")]
    public required int Reposts { get; set; }

    /// <summary>
    /// The channel's id, as `channels.list` answers it.
    /// </summary>
    [JsonPropertyName("channelId")]
    public required string ChannelId { get; set; }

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
