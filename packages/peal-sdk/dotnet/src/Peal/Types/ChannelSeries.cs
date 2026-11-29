using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A channel's numbers day by day over a range.
/// </summary>
[Serializable]
public record ChannelSeries : IJsonOnDeserialized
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
    /// Every day of the range, in order.
    /// </summary>
    [JsonPropertyName("days")]
    public IEnumerable<ChannelDay> Days { get; set; } = new List<ChannelDay>();

    /// <summary>
    /// The channel's followers at the end of the range, and their change over it.
    /// </summary>
    [JsonPropertyName("followers")]
    public required FollowerChange Followers { get; set; }

    /// <summary>
    /// The range's first day.
    /// </summary>
    [JsonPropertyName("from")]
    public required DateOnly From { get; set; }

    /// <summary>
    /// The channel's platform; null for a channel that left the workspace before Peal noted it.
    /// </summary>
    [JsonPropertyName("platform")]
    public Platform? Platform { get; set; }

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
    /// The totals of the channel's posts published over the range.
    /// </summary>
    [JsonPropertyName("totals")]
    public required DashboardTotals Totals { get; set; }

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
