using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A TikTok channel's creator, as the composer shows them.
/// </summary>
[Serializable]
public record TikTokAccount : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether the creator can post now: `ready` with their settings, or `blocked` with the reason.
    /// </summary>
    [JsonPropertyName("posting")]
    public required TikTokAccountPosting Posting { get; set; }

    /// <summary>
    /// Whether this server can post photos to TikTok, which TikTok takes only from an address verified for the server's app.
    /// </summary>
    [JsonPropertyName("takesPhotos")]
    public required bool TakesPhotos { get; set; }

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
