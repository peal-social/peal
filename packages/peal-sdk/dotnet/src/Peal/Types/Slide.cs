using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// One slide of a slide video: an image, with an optional caption and motion.
/// </summary>
[Serializable]
public record Slide : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// A line shown over the bottom of the slide, white on a dark band, as plain text, 120 characters at most. Left out or blank, none.
    /// </summary>
    [JsonPropertyName("caption")]
    public string? Caption { get; set; }

    /// <summary>
    /// The id of a ready JPEG or PNG image of the workspace's library, as `media.list` answers it.
    /// </summary>
    [JsonPropertyName("mediaId")]
    public required string MediaId { get; set; }

    /// <summary>
    /// How the slide moves. Left out, `none`.
    /// </summary>
    [JsonPropertyName("motion")]
    public SlideMotion? Motion { get; set; }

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
