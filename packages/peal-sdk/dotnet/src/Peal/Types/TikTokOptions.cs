using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// How a post goes out on a TikTok account. Scheduling needs `privacyLevel`; `videoCoverTimestampMs` is for a video, `photoTitle`, `autoAddMusic` and `photoCoverIndex` for photos.
/// </summary>
[Serializable]
public record TikTokOptions : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Labels the post as AI-generated content. False when left out.
    /// </summary>
    [JsonPropertyName("aiGenerated")]
    public bool? AiGenerated { get; set; }

    /// <summary>
    /// For a photo post: adds the music TikTok recommends. False when left out.
    /// </summary>
    [JsonPropertyName("autoAddMusic")]
    public bool? AutoAddMusic { get; set; }

    /// <summary>
    /// A paid partnership with a third party, labelled "Paid partnership". Never with `privacyLevel` `SELF_ONLY`.
    /// </summary>
    [JsonPropertyName("brandContent")]
    public bool? BrandContent { get; set; }

    /// <summary>
    /// Promotes the creator's own business, labelled "Promotional content".
    /// </summary>
    [JsonPropertyName("brandOrganic")]
    public bool? BrandOrganic { get; set; }

    /// <summary>
    /// The creator says the post promotes a brand, a product or a service: `brandOrganic`, `brandContent` or both then say whose.
    /// </summary>
    [JsonPropertyName("commercialContent")]
    public bool? CommercialContent { get; set; }

    /// <summary>
    /// Turns comments off. Comments are off when left out, until the creator turns them on.
    /// </summary>
    [JsonPropertyName("disableComment")]
    public bool? DisableComment { get; set; }

    /// <summary>
    /// Turns Duets off. Duets are off when left out, until the creator turns them on.
    /// </summary>
    [JsonPropertyName("disableDuet")]
    public bool? DisableDuet { get; set; }

    /// <summary>
    /// Turns Stitches off. Stitches are off when left out, until the creator turns them on.
    /// </summary>
    [JsonPropertyName("disableStitch")]
    public bool? DisableStitch { get; set; }

    /// <summary>
    /// For a photo post: the place of its cover among its photos, from 0. The first when left out.
    /// </summary>
    [JsonPropertyName("photoCoverIndex")]
    public int? PhotoCoverIndex { get; set; }

    /// <summary>
    /// For a photo post: its title, 90 UTF-16 units at most. None when left out; the post's text is its description.
    /// </summary>
    [JsonPropertyName("photoTitle")]
    public string? PhotoTitle { get; set; }

    /// <summary>
    /// Who can see the post. Needed to schedule, with no default: the creator chooses.
    /// </summary>
    [JsonPropertyName("privacyLevel")]
    public TikTokPrivacyLevel? PrivacyLevel { get; set; }

    /// <summary>
    /// For a video: the frame used as its cover, in milliseconds from its start, within the video. The first frame when left out.
    /// </summary>
    [JsonPropertyName("videoCoverTimestampMs")]
    public int? VideoCoverTimestampMs { get; set; }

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
