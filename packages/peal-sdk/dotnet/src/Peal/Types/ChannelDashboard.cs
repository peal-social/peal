using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A dashboard's numbers for one channel.
/// </summary>
[Serializable]
public record ChannelDashboard : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Followers at the end of the range, and their change over it.
    /// </summary>
    [JsonPropertyName("followers")]
    public required FollowerChange Followers { get; set; }

    /// <summary>
    /// Followers at the end of the range before, and their change over it.
    /// </summary>
    [JsonPropertyName("previousFollowers")]
    public required FollowerChange PreviousFollowers { get; set; }

    /// <summary>
    /// Whether the range before is still all kept. False when a platform's terms keep its numbers for less than the range before goes back (Pinterest 90 days, LinkedIn pages a year): previousTotals and previousFollowers then miss what was deleted, and no change against them should be shown.
    /// </summary>
    [JsonPropertyName("previousKept")]
    public required bool PreviousKept { get; set; }

    /// <summary>
    /// The totals of the posts published over the range before, of the same length.
    /// </summary>
    [JsonPropertyName("previousTotals")]
    public required DashboardTotals PreviousTotals { get; set; }

    /// <summary>
    /// The totals of the posts published over the range.
    /// </summary>
    [JsonPropertyName("totals")]
    public required DashboardTotals Totals { get; set; }

    /// <summary>
    /// The channel's id, as `channels.list` answers it.
    /// </summary>
    [JsonPropertyName("channelId")]
    public required string ChannelId { get; set; }

    /// <summary>
    /// The channel's platform; null for a channel that left the workspace before Peal noted it.
    /// </summary>
    [JsonPropertyName("platform")]
    public Platform? Platform { get; set; }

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
