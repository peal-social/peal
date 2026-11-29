using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The workspace's posts published over a range of days, in a time zone: their latest counts, in all and by channel, what they gained each day, and the five people did the most with.
/// </summary>
[Serializable]
public record AnalyticsSummary : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The latest counts of the range's posts, by channel.
    /// </summary>
    [JsonPropertyName("channels")]
    public IEnumerable<ChannelMetrics> Channels { get; set; } = new List<ChannelMetrics>();

    /// <summary>
    /// Every day of the range, in order.
    /// </summary>
    [JsonPropertyName("days")]
    public IEnumerable<EngagementDay> Days { get; set; } = new List<EngagementDay>();

    /// <summary>
    /// The range's first day.
    /// </summary>
    [JsonPropertyName("from")]
    public required DateOnly From { get; set; }

    /// <summary>
    /// The IANA time zone the days run in, such as Europe/Paris.
    /// </summary>
    [JsonPropertyName("timeZone")]
    public required string TimeZone { get; set; }

    /// <summary>
    /// The range's last day, included.
    /// </summary>
    [JsonPropertyName("to")]
    public required DateOnly To { get; set; }

    /// <summary>
    /// The five posts of the range with the most engagement.
    /// </summary>
    [JsonPropertyName("topPosts")]
    public IEnumerable<TopPost> TopPosts { get; set; } = new List<TopPost>();

    /// <summary>
    /// The latest counts of all the range's posts, added up.
    /// </summary>
    [JsonPropertyName("totals")]
    public required MetricTotals Totals { get; set; }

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
