using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A part of a post that is live on a channel.
/// </summary>
[Serializable]
public record LivePart : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The part's place in the post, from 0 (the first part).
    /// </summary>
    [JsonPropertyName("index")]
    public required int Index { get; set; }

    /// <summary>
    /// The part's address on the platform. Null when the platform gave none, or a member confirmed the part by hand without one.
    /// </summary>
    [JsonPropertyName("permalink")]
    public string? Permalink { get; set; }

    /// <summary>
    /// The platform's id for the part. Null when Peal does not know it, as for a part a member confirmed by hand.
    /// </summary>
    [JsonPropertyName("platformPostId")]
    public string? PlatformPostId { get; set; }

    /// <summary>
    /// When the part went out, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("publishedAt")]
    public required DateTime PublishedAt { get; set; }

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
