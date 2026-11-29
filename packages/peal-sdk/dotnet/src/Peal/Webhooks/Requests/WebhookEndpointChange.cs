using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record WebhookEndpointChange
{
    /// <summary>
    /// The endpoint's id, as `webhooks.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string EndpointId { get; set; }

    /// <summary>
    /// The ids of the channels the endpoint hears about, 50 at most. Empty for every channel again.
    /// </summary>
    [JsonPropertyName("channelIds")]
    public IEnumerable<string>? ChannelIds { get; set; }

    /// <summary>
    /// What the endpoint is for, 200 characters at most.
    /// </summary>
    [JsonPropertyName("description")]
    public string? Description { get; set; }

    /// <summary>
    /// Whether the endpoint is on. Turned off, it is sent nothing and its pending deliveries fail; turned back on, it forgets the failures that turned it off.
    /// </summary>
    [JsonPropertyName("enabled")]
    public bool? Enabled { get; set; }

    /// <summary>
    /// The events the endpoint subscribes to: one at least.
    /// </summary>
    [JsonPropertyName("eventTypes")]
    public IEnumerable<SubscribableWebhookEventType>? EventTypes { get; set; }

    /// <summary>
    /// The whole list of headers, 5 at most, in place of those the endpoint had: `[]` removes them, and leaving it out keeps them.
    /// </summary>
    [JsonPropertyName("headers")]
    public IEnumerable<WebhookHeaderChange>? Headers { get; set; }

    /// <summary>
    /// The HTTPS address Peal sends the events to, 2048 characters at most: on the default port, on a public host, without credentials. Peal follows no redirect from it. On another origin, on an endpoint with headers, `headers` must come with it, each with its `value`, or `[]`.
    /// </summary>
    [JsonPropertyName("url")]
    public string? Url { get; set; }

    /// <summary>
    /// The ids of the workspaces the endpoint hears, 200 at most. Empty for every one again. Only for an endpoint of the `partner` scope (422 `WebhookFilterRefused` on any other).
    /// </summary>
    [JsonPropertyName("workspaceIds")]
    public IEnumerable<string>? WorkspaceIds { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
