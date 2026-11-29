using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a platform takes of one file type. A limit that is null is one the platform does not have, or that Peal does not check.
/// </summary>
[Serializable]
public record MediaFormat : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The file type these limits are for.
    /// </summary>
    [JsonPropertyName("contentType")]
    public required MediaContentType ContentType { get; set; }

    /// <summary>
    /// What kind of file the type is.
    /// </summary>
    [JsonPropertyName("kind")]
    public required MediaKind Kind { get; set; }

    /// <summary>
    /// The widest the file may be: its width divided by its height, the bound included. Null when Peal checks no such limit.
    /// </summary>
    [JsonPropertyName("maxAspectRatio")]
    public double? MaxAspectRatio { get; set; }

    /// <summary>
    /// The largest the file may be, in bytes. Null when Peal checks no such limit.
    /// </summary>
    [JsonPropertyName("maxByteSize")]
    public long? MaxByteSize { get; set; }

    /// <summary>
    /// The longest the file may play, in milliseconds. Null when Peal checks no such limit.
    /// </summary>
    [JsonPropertyName("maxDurationMs")]
    public int? MaxDurationMs { get; set; }

    /// <summary>
    /// The most files a post holding a file of this type may show. Null when Peal checks no such limit.
    /// </summary>
    [JsonPropertyName("maxMediaWith")]
    public int? MaxMediaWith { get; set; }

    /// <summary>
    /// The most pixels the file may have: its width times its height. Null when Peal checks no such limit.
    /// </summary>
    [JsonPropertyName("maxPixels")]
    public int? MaxPixels { get; set; }

    /// <summary>
    /// The most pixels each of the width and the height may have. Null when Peal checks no such limit.
    /// </summary>
    [JsonPropertyName("maxSide")]
    public int? MaxSide { get; set; }

    /// <summary>
    /// The most pixels the width and the height may have together. Left out where the platform has no such limit.
    /// </summary>
    [JsonPropertyName("maxSideSum")]
    public int? MaxSideSum { get; set; }

    /// <summary>
    /// The tallest the file may be: its width divided by its height, the bound included. Null when Peal checks no such limit.
    /// </summary>
    [JsonPropertyName("minAspectRatio")]
    public double? MinAspectRatio { get; set; }

    /// <summary>
    /// The smallest the file may be, in bytes. Null when Peal checks no such limit.
    /// </summary>
    [JsonPropertyName("minByteSize")]
    public long? MinByteSize { get; set; }

    /// <summary>
    /// The shortest the file may play, in milliseconds. Null when Peal checks no such limit.
    /// </summary>
    [JsonPropertyName("minDurationMs")]
    public int? MinDurationMs { get; set; }

    /// <summary>
    /// The fewest pixels each of the width and the height may have. Null when Peal checks no such limit.
    /// </summary>
    [JsonPropertyName("minSide")]
    public int? MinSide { get; set; }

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
