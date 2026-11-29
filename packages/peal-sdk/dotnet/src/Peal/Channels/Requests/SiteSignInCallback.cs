using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record SiteSignInCallback
{
    /// <summary>
    /// The website's platform: `wordpressCom`.
    /// </summary>
    [JsonIgnore]
    public required OAuthSitePlatform Platform { get; set; }

    /// <summary>
    /// The `code` query parameter the platform added, when the sign-in went through. 2048 characters at most.
    /// </summary>
    [JsonPropertyName("code")]
    public string? Code { get; set; }

    /// <summary>
    /// The `error` query parameter the platform added, when the sign-in did not go through. 256 characters at most.
    /// </summary>
    [JsonPropertyName("error")]
    public string? Error { get; set; }

    /// <summary>
    /// The `state` query parameter, which names the sign-in. 1 to 256 characters.
    /// </summary>
    [JsonPropertyName("state")]
    public required string State { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
