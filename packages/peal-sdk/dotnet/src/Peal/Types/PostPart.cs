using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A part of a post that follows its first. On a platform with threads it goes out as a reply to the part before it; on one that takes comments, as a comment under the post (`followUps` in the platform's capabilities).
/// </summary>
[Serializable]
public record PostPart : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many seconds it waits after the part before it went out, from 0 (at once) to 86400 (a day).
    /// </summary>
    [JsonPropertyName("delaySeconds")]
    public required int DelaySeconds { get; set; }

    /// <summary>
    /// The images and videos it shows, in order, 20 at most, each file once.
    /// </summary>
    [JsonPropertyName("media")]
    public IEnumerable<MediaAttachment> Media { get; set; } = new List<MediaAttachment>();

    /// <summary>
    /// The text, and optionally the media, it has instead on some of its channels, one override per channel at most.
    /// </summary>
    [JsonPropertyName("overrides")]
    public IEnumerable<TextOverride> Overrides { get; set; } = new List<TextOverride>();

    /// <summary>
    /// Its text, 65536 characters at most: plain text, with mentions and hashtags written as text. Each platform's own limit is checked when the post is scheduled.
    /// </summary>
    [JsonPropertyName("text")]
    public required string Text { get; set; }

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
