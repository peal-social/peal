using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A webhook endpoint with its signing secret, answered once, when the endpoint is created or its secret rotated.
/// </summary>
[Serializable]
public record WebhookEndpointSecret : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The endpoint.
    /// </summary>
    [JsonPropertyName("endpoint")]
    public required WebhookEndpoint Endpoint { get; set; }

    /// <summary>
    /// The signing secret (`whsec_…`), shown this once: verify each delivery's `webhook-signature` with it.
    /// </summary>
    [JsonPropertyName("secret")]
    public required string Secret { get; set; }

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
