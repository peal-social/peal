using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A workspace's analytics over a range of days, in one answer: the range and the one before it, the totals and followers of each with what changed, the same by channel and by platform, each day, and the posts people did the most with.
/// </summary>
[Serializable]
public record AnalyticsDashboard : IJsonOnDeserialized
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
    /// The same numbers, by channel.
    /// </summary>
    [JsonPropertyName("channels")]
    public IEnumerable<ChannelDashboard> Channels { get; set; } = new List<ChannelDashboard>();

    /// <summary>
    /// Every day of the range, in order.
    /// </summary>
    [JsonPropertyName("days")]
    public IEnumerable<DashboardDay> Days { get; set; } = new List<DashboardDay>();

    /// <summary>
    /// The range's first day.
    /// </summary>
    [JsonPropertyName("from")]
    public required DateOnly From { get; set; }

    /// <summary>
    /// The same numbers, by platform.
    /// </summary>
    [JsonPropertyName("platforms")]
    public IEnumerable<PlatformDashboard> Platforms { get; set; } = new List<PlatformDashboard>();

    /// <summary>
    /// The range before, of the same length, which the trend compares with.
    /// </summary>
    [JsonPropertyName("previous")]
    public required AnalyticsDashboardPrevious Previous { get; set; }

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
    /// The posts with the most engagement, as many as `topPosts` asked: 5 unless said, 25 at most.
    /// </summary>
    [JsonPropertyName("topPosts")]
    public IEnumerable<TopPost> TopPosts { get; set; } = new List<TopPost>();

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
