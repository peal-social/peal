using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a platform takes of a post's images and videos.
/// </summary>
[Serializable]
public record MediaCapabilities : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// What the platform takes of each file's alt text.
    /// </summary>
    [JsonPropertyName("altText")]
    public required MediaCapabilitiesAltText AltText { get; set; }

    /// <summary>
    /// The file types the platform takes, each with its limits; a type left out is refused. Null when Peal knows none of the platform's media rules yet.
    /// </summary>
    [JsonPropertyName("formats")]
    public IEnumerable<MediaFormat>? Formats { get; set; }

    /// <summary>
    /// The most images and videos a post may show, together.
    /// </summary>
    [JsonPropertyName("maxCount")]
    public required int MaxCount { get; set; }

    /// <summary>
    /// The most bytes all of a part's files may weigh together. Left out where the platform has no such limit.
    /// </summary>
    [JsonPropertyName("maxTotalByteSize")]
    public long? MaxTotalByteSize { get; set; }

    /// <summary>
    /// The most videos a post may show. Null when Peal checks no such limit apart from `maxCount`.
    /// </summary>
    [JsonPropertyName("maxVideos")]
    public int? MaxVideos { get; set; }

    /// <summary>
    /// Whether one post may show images and videos together. Null when Peal does not know.
    /// </summary>
    [JsonPropertyName("mixesKinds")]
    public bool? MixesKinds { get; set; }

    /// <summary>
    /// Whether the platform publishes nothing without an image or a video.
    /// </summary>
    [JsonPropertyName("required")]
    public required bool Required { get; set; }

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
