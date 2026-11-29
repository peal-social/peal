using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// API requests a minute, per key and per application. With a payment method, the server's setting decides.
/// </summary>
[Serializable]
public record RateCardApiRequestsPerMinute : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The rate limit staff may set for a workspace on request.
    /// </summary>
    [JsonPropertyName("onRequest")]
    public required int OnRequest { get; set; }

    /// <summary>
    /// The rate limit of a billing account without a payment method.
    /// </summary>
    [JsonPropertyName("withoutPaymentMethod")]
    public required int WithoutPaymentMethod { get; set; }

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
