using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// When one channel's posts did best over a range, by weekday and hour: a description of its past, never a prediction.
/// </summary>
[Serializable]
public record BestTimes : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The best hours, 5 at most, by median then by posts; empty when the range has too few posts.
    /// </summary>
    [JsonPropertyName("best")]
    public IEnumerable<BestTimesHour> Best { get; set; } = new List<BestTimesHour>();

    /// <summary>
    /// Every weekday and hour with a post, by weekday then hour.
    /// </summary>
    [JsonPropertyName("buckets")]
    public IEnumerable<BestTimesHour> Buckets { get; set; } = new List<BestTimesHour>();

    /// <summary>
    /// The channel's id, as `channels.list` answers it.
    /// </summary>
    [JsonPropertyName("channelId")]
    public required string ChannelId { get; set; }

    /// <summary>
    /// Whether the platform gives any of likes, reposts, replies and quotes.
    /// </summary>
    [JsonPropertyName("counted")]
    public required bool Counted { get; set; }

    /// <summary>
    /// How many days were read: those asked, or fewer where the platform lets Peal keep less.
    /// </summary>
    [JsonPropertyName("days")]
    public required int Days { get; set; }

    /// <summary>
    /// Whether the range holds enough posts to rank its hours.
    /// </summary>
    [JsonPropertyName("enough")]
    public required bool Enough { get; set; }

    /// <summary>
    /// The range's first day.
    /// </summary>
    [JsonPropertyName("from")]
    public required DateOnly From { get; set; }

    /// <summary>
    /// The fewest posts the range needs for its hours to be ranked.
    /// </summary>
    [JsonPropertyName("minimumPosts")]
    public required int MinimumPosts { get; set; }

    /// <summary>
    /// The fewest posts an hour needs to have a median.
    /// </summary>
    [JsonPropertyName("minimumPostsPerHour")]
    public required int MinimumPostsPerHour { get; set; }

    /// <summary>
    /// The channel's platform.
    /// </summary>
    [JsonPropertyName("platform")]
    public required Platform Platform { get; set; }

    /// <summary>
    /// How many posts were weighed.
    /// </summary>
    [JsonPropertyName("posts")]
    public required int Posts { get; set; }

    /// <summary>
    /// How many posts were left out because they went live less than 48 hours ago.
    /// </summary>
    [JsonPropertyName("recent")]
    public required int Recent { get; set; }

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
