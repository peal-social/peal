using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ConnectSite
{
    /// <summary>
    /// The site's address as a visitor types it: its home page, on HTTPS. 2048 characters at most.
    /// </summary>
    [JsonPropertyName("address")]
    public required string Address { get; set; }

    /// <summary>
    /// An application password made for Peal on the user's profile page, 200 characters at most. Peal keeps it encrypted and never shows it again.
    /// </summary>
    [JsonPropertyName("applicationPassword")]
    public required string ApplicationPassword { get; set; }

    /// <summary>
    /// The kind of website: `wordpress`.
    /// </summary>
    [JsonPropertyName("platform")]
    public required SitePlatform Platform { get; set; }

    /// <summary>
    /// The login name of the user Peal publishes as, 200 characters at most.
    /// </summary>
    [JsonPropertyName("userName")]
    public required string UserName { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
