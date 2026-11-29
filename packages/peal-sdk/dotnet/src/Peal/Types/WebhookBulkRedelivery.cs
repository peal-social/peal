using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a call to send many deliveries again did.
/// </summary>
[Serializable]
public record WebhookBulkRedelivery : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The new deliveries, still pending: one per delivery sent again.
    /// </summary>
    [JsonPropertyName("redelivered")]
    public IEnumerable<WebhookDelivery> Redelivered { get; set; } = new List<WebhookDelivery>();

    /// <summary>
    /// How many more failed deliveries the selection holds: call again for them. 0 for a call by ids.
    /// </summary>
    [JsonPropertyName("remaining")]
    public required int Remaining { get; set; }

    /// <summary>
    /// The deliveries asked for that were not sent again.
    /// </summary>
    [JsonPropertyName("skipped")]
    public IEnumerable<WebhookRedeliverySkipped> Skipped { get; set; } =
        new List<WebhookRedeliverySkipped>();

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
