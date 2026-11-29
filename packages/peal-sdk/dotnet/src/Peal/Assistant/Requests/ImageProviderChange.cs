using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ImageProviderChange
{
    /// <summary>
    /// The provider's key: visible ASCII without spaces, 500 characters at most. Required unless the workspace has one stored and `baseUrl` stays exactly the same, when the stored one is kept. Peal keeps it encrypted and never shows it again.
    /// </summary>
    [JsonPropertyName("apiKey")]
    public string? ApiKey { get; set; }

    /// <summary>
    /// The API's base address, public HTTPS, 2048 characters at most: for `openai-compatible`, the one `/images/generations` follows, such as `https://images.example.com/v1`. Left out, the provider's own address; `openai-compatible` has none, and needs it.
    /// </summary>
    [JsonPropertyName("baseUrl")]
    public string? BaseUrl { get; set; }

    /// <summary>
    /// The model the provider is asked for, on one line, 200 characters at most.
    /// </summary>
    [JsonPropertyName("model")]
    public required string Model { get; set; }

    /// <summary>
    /// The provider by name, which sets the API it speaks and its default address. `openai-compatible` when left out.
    /// </summary>
    [JsonPropertyName("provider")]
    public AiImageProvider? Provider { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
