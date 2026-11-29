using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// An image or a video of the workspace's media library, shown with the post.
/// </summary>
[Serializable]
public record MediaAttachment : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The text that describes the file to people who cannot see it, 5000 characters at most. Empty when it has none. Each platform's own limit is checked when the post is scheduled.
    /// </summary>
    [JsonPropertyName("altText")]
    public required string AltText { get; set; }

    /// <summary>
    /// The id of a file of the workspace's media library, as `media.list` answers it.
    /// </summary>
    [JsonPropertyName("mediaId")]
    public required string MediaId { get; set; }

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
