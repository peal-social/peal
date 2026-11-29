using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The platforms this server can connect accounts of: those Peal has a way to connect, and whose settings the server has, such as an app registered on the platform or a Google OAuth client. Clients offer only these.
/// </summary>
[Serializable]
public record ConnectablePlatforms : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The ways this server connects Instagram accounts, the one it prefers first. Empty when Instagram is not among `platforms`.
    /// </summary>
    [JsonPropertyName("instagramConnections")]
    public IEnumerable<InstagramConnection> InstagramConnections { get; set; } =
        new List<InstagramConnection>();

    /// <summary>
    /// What this server connects on LinkedIn: profiles, pages, or both. Empty when LinkedIn is not among `platforms`.
    /// </summary>
    [JsonPropertyName("linkedinConnections")]
    public IEnumerable<LinkedInConnection> LinkedinConnections { get; set; } =
        new List<LinkedInConnection>();

    /// <summary>
    /// The platforms with a sign-in page, in Peal's order: start one with `channels.connect`. The chats are in `chats`.
    /// </summary>
    [JsonPropertyName("platforms")]
    public IEnumerable<Platform> Platforms { get; set; } = new List<Platform>();

    /// <summary>
    /// The chats this server connects, each with a secret its member pastes (`channels.connectChat`), without a sign-in page.
    /// </summary>
    [JsonPropertyName("chats")]
    public IEnumerable<ChatPlatform>? Chats { get; set; }

    /// <summary>
    /// The websites this server connects: those by address, those by key, and WordPress.com when the server has its sign-in app.
    /// </summary>
    [JsonPropertyName("sites")]
    public IEnumerable<SitePlatform>? Sites { get; set; }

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
