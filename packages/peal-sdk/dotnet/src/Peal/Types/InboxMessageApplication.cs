using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// An application (an OAuth client) the workspace's owner let read and answer its direct messages.
/// </summary>
[Serializable]
public record InboxMessageApplication : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The application's OAuth client id.
    /// </summary>
    [JsonPropertyName("clientId")]
    public required string ClientId { get; set; }

    /// <summary>
    /// When the owner allowed it, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("grantedAt")]
    public required DateTime GrantedAt { get; set; }

    /// <summary>
    /// The user id of the owner who allowed it. Null once their account is closed.
    /// </summary>
    [JsonPropertyName("grantedBy")]
    public string? GrantedBy { get; set; }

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
