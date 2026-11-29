using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record SearchDeliveriesWebhooksRequest
{
    /// <summary>
    /// The `nextCursor` of the page before, for the next page. The first page when left out.
    /// </summary>
    [JsonIgnore]
    public string? Cursor { get; set; }

    /// <summary>
    /// How many deliveries to answer, from 1 to 100. 30 when left out.
    /// </summary>
    [JsonIgnore]
    public string? Limit { get; set; }

    /// <summary>
    /// Only the deliveries of this event type.
    /// </summary>
    [JsonIgnore]
    public WebhookEventType? EventType { get; set; }

    /// <summary>
    /// Only the deliveries in this status.
    /// </summary>
    [JsonIgnore]
    public WebhookDeliveryStatus? Status { get; set; }

    /// <summary>
    /// Only the deliveries to this endpoint.
    /// </summary>
    [JsonIgnore]
    public string? EndpointId { get; set; }

    /// <summary>
    /// Only the deliveries made at or after this instant, in UTC (ISO 8601).
    /// </summary>
    [JsonIgnore]
    public DateTime? Since { get; set; }

    /// <summary>
    /// Only the deliveries made before this instant, in UTC (ISO 8601).
    /// </summary>
    [JsonIgnore]
    public DateTime? Until { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
