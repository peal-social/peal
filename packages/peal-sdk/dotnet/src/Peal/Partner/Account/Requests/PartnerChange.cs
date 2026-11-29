using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Partner_;

[Serializable]
public record PartnerChange
{
    /// <summary>
    /// The accent colour, as `#RRGGBB`, with at least 3:1 contrast against white and against `#FAFAF9`. Null removes it.
    /// </summary>
    [JsonPropertyName("accentColor")]
    public string? AccentColor { get; set; }

    /// <summary>
    /// The logo's HTTPS address, 2048 characters at most, shown from there on the hosted pages. Null removes it.
    /// </summary>
    [JsonPropertyName("logoUrl")]
    public string? LogoUrl { get; set; }

    /// <summary>
    /// The partner's name, which its customers read on the hosted pages: from 1 to 80 characters.
    /// </summary>
    [JsonPropertyName("name")]
    public string? Name { get; set; }

    /// <summary>
    /// The origins a hosted page may send a customer back to, 20 at most, in place of the whole list. Each is an origin as browsers write it (`https://app.example.com`).
    /// </summary>
    [JsonPropertyName("returnOrigins")]
    public IEnumerable<string>? ReturnOrigins { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
