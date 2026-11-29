using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ConnectSiteWithKey
{
    /// <summary>
    /// The key the member made for Peal: a DEV API key, or a Hashnode personal access token. 200 characters at most. Peal keeps it encrypted and never shows it again.
    /// </summary>
    [JsonPropertyName("apiKey")]
    public required string ApiKey { get; set; }

    /// <summary>
    /// The publishing platform: `devto` or `hashnode`.
    /// </summary>
    [JsonPropertyName("platform")]
    public required KeySitePlatform Platform { get; set; }

    /// <summary>
    /// Hashnode: the address of the publication to publish to, such as blog.example.com. Left out, the only publication the token's member has.
    /// </summary>
    [JsonPropertyName("publication")]
    public string? Publication { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
