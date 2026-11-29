using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record CredentialUser : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The OAuth client the token was issued to. Null in a session of the person's own.
    /// </summary>
    [JsonPropertyName("application")]
    public CredentialApplication? Application { get; set; }

    /// <summary>
    /// The user id of the staff member acting as the person, in a session they opened as them. Null otherwise.
    /// </summary>
    [JsonPropertyName("impersonatedBy")]
    public string? ImpersonatedBy { get; set; }

    /// <summary>
    /// The person's user id.
    /// </summary>
    [JsonPropertyName("userId")]
    public required string UserId { get; set; }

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
