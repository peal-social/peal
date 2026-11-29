using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record SendTestWebhooksRequest
{
    /// <summary>
    /// The endpoint's id, as `webhooks.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string EndpointId { get; set; }

    /// <summary>
    /// Send a sample of this event type in place of `webhook.test`.
    /// </summary>
    [JsonIgnore]
    public SubscribableWebhookEventType? EventType { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
