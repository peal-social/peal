using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// An endpoint's failed deliveries to send again, made in a time range, of a type.
/// </summary>
[Serializable]
public record WebhookRedeliveryOfFailed : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The id of the endpoint whose failed deliveries to send.
    /// </summary>
    [JsonPropertyName("endpointId")]
    public required string EndpointId { get; set; }

    /// <summary>
    /// Only the deliveries of this event type. Any when left out.
    /// </summary>
    [JsonPropertyName("eventType")]
    public SubscribableWebhookEventType? EventType { get; set; }

    /// <summary>
    /// Only the deliveries made at or after this instant, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("since")]
    public DateTime? Since { get; set; }

    /// <summary>
    /// Only the deliveries made before this instant, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("until")]
    public DateTime? Until { get; set; }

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
