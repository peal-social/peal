using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record NewWebhookEndpoint
{
    /// <summary>
    /// The ids of the channels the endpoint hears about, 50 at most. Every channel when left out or empty. An event about no channel (a file, a boost) reaches it whatever it lists.
    /// </summary>
    [JsonPropertyName("channelIds")]
    public IEnumerable<string>? ChannelIds { get; set; }

    /// <summary>
    /// What the endpoint is for, 200 characters at most. Empty when left out.
    /// </summary>
    [JsonPropertyName("description")]
    public string? Description { get; set; }

    /// <summary>
    /// Whether the endpoint is on. On when left out.
    /// </summary>
    [JsonPropertyName("enabled")]
    public bool? Enabled { get; set; }

    /// <summary>
    /// The events the endpoint subscribes to: one at least.
    /// </summary>
    [JsonPropertyName("eventTypes")]
    public IEnumerable<SubscribableWebhookEventType> EventTypes { get; set; } =
        new List<SubscribableWebhookEventType>();

    /// <summary>
    /// Headers every delivery carries beside Peal's own, 5 at most, each name once whatever its case. None when left out.
    /// </summary>
    [JsonPropertyName("headers")]
    public IEnumerable<WebhookHeader>? Headers { get; set; }

    /// <summary>
    /// What the endpoint hears. `workspace` when left out; `partner` only in a partner account's home workspace.
    /// </summary>
    [JsonPropertyName("scope")]
    public WebhookEndpointScope? Scope { get; set; }

    /// <summary>
    /// The HTTPS address Peal sends the events to, 2048 characters at most: on the default port, on a public host, without credentials. Peal follows no redirect from it.
    /// </summary>
    [JsonPropertyName("url")]
    public required string Url { get; set; }

    /// <summary>
    /// The ids of the workspaces a `partner` endpoint hears, 200 at most, its home workspace only if listed. Every one when left out or empty. Refused on any other scope.
    /// </summary>
    [JsonPropertyName("workspaceIds")]
    public IEnumerable<string>? WorkspaceIds { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
