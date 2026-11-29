using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record RedeliverWebhooksRequest
{
    /// <summary>
    /// The endpoint's id, as `webhooks.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string EndpointId { get; set; }

    /// <summary>
    /// The delivery's id, as the endpoint's deliveries answer it.
    /// </summary>
    [JsonIgnore]
    public required string DeliveryId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
