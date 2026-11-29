using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// How a post goes out on a YouTube channel. Scheduling needs `title` and `madeForKids`; `thumbnailMediaId` names an image of the library, set once the video is uploaded.
/// </summary>
[Serializable]
public record YouTubeOptions : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The id of the video's category, as the `youtubeVideoCategories` lookup answers it: digits, such as "22".
    /// </summary>
    [JsonPropertyName("categoryId")]
    public string? CategoryId { get; set; }

    /// <summary>
    /// Whether the video holds altered or synthetic content that looks real, which YouTube labels. False when left out.
    /// </summary>
    [JsonPropertyName("containsSyntheticMedia")]
    public bool? ContainsSyntheticMedia { get; set; }

    /// <summary>
    /// The language of the title and the description, as a BCP 47 tag such as "en" or "pt-BR".
    /// </summary>
    [JsonPropertyName("defaultLanguage")]
    public string? DefaultLanguage { get; set; }

    /// <summary>
    /// Whether other sites may embed the video. YouTube decides when left out.
    /// </summary>
    [JsonPropertyName("embeddable")]
    public bool? Embeddable { get; set; }

    /// <summary>
    /// The video's licence. YouTube decides when left out, from the channel's upload defaults.
    /// </summary>
    [JsonPropertyName("license")]
    public YouTubeLicense? License { get; set; }

    /// <summary>
    /// Whether the video is made for kids, which YouTube asks of every upload. Needed to schedule.
    /// </summary>
    [JsonPropertyName("madeForKids")]
    public bool? MadeForKids { get; set; }

    /// <summary>
    /// Whether the channel's subscribers are told about the video. True when left out.
    /// </summary>
    [JsonPropertyName("notifySubscribers")]
    public bool? NotifySubscribers { get; set; }

    /// <summary>
    /// Who can watch the video. `public` when left out.
    /// </summary>
    [JsonPropertyName("privacy")]
    public YouTubePrivacy? Privacy { get; set; }

    /// <summary>
    /// Whether the video's extended statistics are public. YouTube decides when left out.
    /// </summary>
    [JsonPropertyName("publicStatsViewable")]
    public bool? PublicStatsViewable { get; set; }

    /// <summary>
    /// The day the video was recorded, as `2026-11-27`.
    /// </summary>
    [JsonPropertyName("recordingDate")]
    public string? RecordingDate { get; set; }

    /// <summary>
    /// The video's tags, without commas: 500 characters at most together, the commas between them counted, and the quotes YouTube puts around a tag with a space.
    /// </summary>
    [JsonPropertyName("tags")]
    public IEnumerable<string>? Tags { get; set; }

    /// <summary>
    /// The id of an image of the workspace's library, JPEG or PNG, 8388608 bytes at most, set as the thumbnail once the video is uploaded. A channel YouTube does not allow it keeps its own, and the target is published with `thumbnailNotSet`.
    /// </summary>
    [JsonPropertyName("thumbnailMediaId")]
    public string? ThumbnailMediaId { get; set; }

    /// <summary>
    /// The video's title: 100 characters at most, without "&lt;" or "&gt;". Needed to schedule.
    /// </summary>
    [JsonPropertyName("title")]
    public string? Title { get; set; }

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
