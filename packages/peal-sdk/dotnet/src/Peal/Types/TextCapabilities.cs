using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a platform takes of a post's text. A count that is null is one Peal does not check, and the platform may still refuse the post.
/// </summary>
[Serializable]
public record TextCapabilities : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Characters the platform refuses anywhere in the text.
    /// </summary>
    [JsonPropertyName("forbiddenCharacters")]
    public IEnumerable<string> ForbiddenCharacters { get; set; } = new List<string>();

    /// <summary>
    /// The limits on the text. Every one applies, the last one being Peal's own.
    /// </summary>
    [JsonPropertyName("limits")]
    public IEnumerable<TextLimit> Limits { get; set; } = new List<TextLimit>();

    /// <summary>
    /// The limits on a part's text when the part shows media (a caption), in place of `limits`, the last one being Peal's own. Left out where `limits` apply with media too.
    /// </summary>
    [JsonPropertyName("limitsWithMedia")]
    public IEnumerable<TextLimit>? LimitsWithMedia { get; set; }

    /// <summary>
    /// The most hashtags the text may hold. Null when Peal does not check it.
    /// </summary>
    [JsonPropertyName("maxHashtags")]
    public int? MaxHashtags { get; set; }

    /// <summary>
    /// The most different links the text may hold: the same link twice counts once. Null when Peal does not check it.
    /// </summary>
    [JsonPropertyName("maxLinks")]
    public int? MaxLinks { get; set; }

    /// <summary>
    /// The most mentions the text may hold. Null when Peal does not check it.
    /// </summary>
    [JsonPropertyName("maxMentions")]
    public int? MaxMentions { get; set; }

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
