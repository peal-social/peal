using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A period's usage, added up.
/// </summary>
[Serializable]
public record UsageTotals : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The days' `assistantImages` added up.
    /// </summary>
    [JsonPropertyName("assistantImages")]
    public required int AssistantImages { get; set; }

    /// <summary>
    /// The days' `billableAccounts` added up: the account-days per-account pricing bills over the period. Null when no day has them.
    /// </summary>
    [JsonPropertyName("billableAccountDays")]
    public long? BillableAccountDays { get; set; }

    /// <summary>
    /// The period's posts, by platform.
    /// </summary>
    [JsonPropertyName("byPlatform")]
    public IEnumerable<PlatformPosts> ByPlatform { get; set; } = new List<PlatformPosts>();

    /// <summary>
    /// The days' `channels` added up, the days without a snapshot left out.
    /// </summary>
    [JsonPropertyName("channelDays")]
    public required long ChannelDays { get; set; }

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
    /// The posts of each calendar month (UTC) the period touches, whole, on each platform that bills the server per post.
    /// </summary>
    [JsonPropertyName("meteredPosts")]
    public IEnumerable<MeteredPosts> MeteredPosts { get; set; } = new List<MeteredPosts>();

    /// <summary>
    /// The days' `outboundMessages` added up.
    /// </summary>
    [JsonPropertyName("outboundMessages")]
    public required int OutboundMessages { get; set; }

    /// <summary>
    /// The days' `publishedPosts` added up.
    /// </summary>
    [JsonPropertyName("publishedPosts")]
    public required int PublishedPosts { get; set; }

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
