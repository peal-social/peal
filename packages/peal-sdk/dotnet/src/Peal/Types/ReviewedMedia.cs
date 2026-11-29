using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// An image, a video or a document (a PDF, on LinkedIn) a post shows, as a reviewer sees it.
/// </summary>
[Serializable]
public record ReviewedMedia : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The file's alt text. Empty when it has none; a document has none.
    /// </summary>
    [JsonPropertyName("altText")]
    public required string AltText { get; set; }

    /// <summary>
    /// What kind of file it is. Null, as `url` is, for a file that cannot be shown.
    /// </summary>
    [JsonPropertyName("kind")]
    public MediaKind? Kind { get; set; }

    /// <summary>
    /// The id of the file in the workspace's media.
    /// </summary>
    [JsonPropertyName("mediaId")]
    public required string MediaId { get; set; }

    /// <summary>
    /// An address that reads the file from the media store, for two hours. Null for a file that cannot be shown.
    /// </summary>
    [JsonPropertyName("url")]
    public string? Url { get; set; }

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
