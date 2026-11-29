using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a post would be on one of its channels: its first part as the channel receives it, counted as the platform counts it, the parts after it, and what the platform or the account would refuse.
/// </summary>
[Serializable]
public record ChannelPreview : IJsonOnDeserialized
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
    /// How many hashtags it holds.
    /// </summary>
    [JsonPropertyName("hashtags")]
    public required LimitedCount Hashtags { get; set; }

    /// <summary>
    /// How many different links it holds.
    /// </summary>
    [JsonPropertyName("links")]
    public required LimitedCount Links { get; set; }

    /// <summary>
    /// How many images and videos the channel receives with it.
    /// </summary>
    [JsonPropertyName("media")]
    public required LimitedCount Media { get; set; }

    /// <summary>
    /// How many mentions it holds.
    /// </summary>
    [JsonPropertyName("mentions")]
    public required LimitedCount Mentions { get; set; }

    /// <summary>
    /// The parts after the first, in order; none for a post alone. They are previewed whether or not the platform takes parts: where it takes none, `violations` holds `tooManyParts`.
    /// </summary>
    [JsonPropertyName("parts")]
    public IEnumerable<PartPreview> Parts { get; set; } = new List<PartPreview>();

    /// <summary>
    /// The channel's platform.
    /// </summary>
    [JsonPropertyName("platform")]
    public required Platform Platform { get; set; }

    /// <summary>
    /// The text the channel receives for the first part: its override there, or the post's own, signatures included.
    /// </summary>
    [JsonPropertyName("text")]
    public required string Text { get; set; }

    /// <summary>
    /// Its length against each of the platform's limits, one per limit: Bluesky counts graphemes and bytes. None where the format the options choose sends no text.
    /// </summary>
    [JsonPropertyName("textCounts")]
    public IEnumerable<TextCount> TextCounts { get; set; } = new List<TextCount>();

    /// <summary>
    /// True when the post has text for the channel and its format (a story) goes out without it: a note, not a violation. Left out otherwise.
    /// </summary>
    [JsonPropertyName("textNotSent")]
    public bool? TextNotSent { get; set; }

    /// <summary>
    /// Everything the platform, or the account, would refuse on this channel; a violation of a later part names it by `part`.
    /// </summary>
    [JsonPropertyName("violations")]
    public IEnumerable<ContentViolation> Violations { get; set; } = new List<ContentViolation>();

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
