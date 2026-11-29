using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A delivery a call did not send again, and why.
/// </summary>
[Serializable]
public record WebhookRedeliverySkipped : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The id of the delivery that was not sent again.
    /// </summary>
    [JsonPropertyName("deliveryId")]
    public required string DeliveryId { get; set; }

    /// <summary>
    /// Why it was not sent again.
    /// </summary>
    [JsonPropertyName("reason")]
    public required WebhookRedeliverySkip Reason { get; set; }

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
