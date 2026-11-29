using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ShortLinkSettings
{
    /// <summary>
    /// Whether new posts ask for short links unless they say not (`shortenLinks`).
    /// </summary>
    [JsonPropertyName("byDefault")]
    public required bool ByDefault { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
