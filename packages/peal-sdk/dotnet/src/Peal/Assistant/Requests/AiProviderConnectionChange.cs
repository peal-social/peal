using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record AiProviderConnectionChange
{
    /// <summary>
    /// The provider, by its name in Peal's catalogue.
    /// </summary>
    [JsonIgnore]
    public required AiProvider Provider { get; set; }

    /// <summary>
    /// The provider's key: visible ASCII without spaces, 500 characters at most. Required unless the workspace has one stored for this provider that can be read and `baseUrl` stays exactly the same, when the stored one is kept. Peal keeps it encrypted and never shows it again.
    /// </summary>
    [JsonPropertyName("apiKey")]
    public string? ApiKey { get; set; }

    /// <summary>
    /// Where the provider is reached, public HTTPS, 2048 characters at most. Left out, its own address; `openai-compatible` has none, and needs the one `/chat/completions` and `/images/generations` follow, such as `https://ai.example.com/v1`.
    /// </summary>
    [JsonPropertyName("baseUrl")]
    public string? BaseUrl { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
