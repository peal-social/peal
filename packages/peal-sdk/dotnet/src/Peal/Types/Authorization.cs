using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Where to send the browser to sign in to the platform. The platform sends it back to the web app's callback page, which completes the connection.
/// </summary>
[Serializable]
public record Authorization : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The platform's sign-in page, where the browser goes next. The platform sends it back to the web app's callback page.
    /// </summary>
    [JsonPropertyName("authorizationUrl")]
    public required string AuthorizationUrl { get; set; }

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
