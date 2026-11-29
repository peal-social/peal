using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Where a workspace is told what happens in it. It never shows its signing secret, which is shown once, when it is created or rotated.
/// </summary>
[Serializable]
public record WebhookEndpoint : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The ids of the channels it hears about, as saved. Empty for every channel. An event about no channel (a file, a boost) reaches it whatever it lists.
    /// </summary>
    [JsonPropertyName("channelIds")]
    public IEnumerable<string> ChannelIds { get; set; } = new List<string>();

    /// <summary>
    /// When the endpoint was created, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// What the endpoint is for. Empty when none was given.
    /// </summary>
    [JsonPropertyName("description")]
    public required string Description { get; set; }

    /// <summary>
    /// When the endpoint was turned off, in UTC (ISO 8601). Null while it is on.
    /// </summary>
    [JsonPropertyName("disabledAt")]
    public DateTime? DisabledAt { get; set; }

    /// <summary>
    /// Why the endpoint was turned off. Null while it is on.
    /// </summary>
    [JsonPropertyName("disabledReason")]
    public WebhookDisabledReason? DisabledReason { get; set; }

    /// <summary>
    /// Whether the endpoint is on. Off, it is sent nothing, and events that happen meanwhile are not kept for it.
    /// </summary>
    [JsonPropertyName("enabled")]
    public required bool Enabled { get; set; }

    /// <summary>
    /// The events the endpoint subscribes to.
    /// </summary>
    [JsonPropertyName("eventTypes")]
    public IEnumerable<SubscribableWebhookEventType> EventTypes { get; set; } =
        new List<SubscribableWebhookEventType>();

    /// <summary>
    /// Since when every attempt has failed, in UTC (ISO 8601). Null once one succeeded.
    /// </summary>
    [JsonPropertyName("failingSince")]
    public DateTime? FailingSince { get; set; }

    /// <summary>
    /// The names of the headers its deliveries carry beside Peal's own. Their values are never shown: send them again to change them.
    /// </summary>
    [JsonPropertyName("headerNames")]
    public IEnumerable<string> HeaderNames { get; set; } = new List<string>();

    /// <summary>
    /// The endpoint's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// Until when the secret before the last rotation still signs deliveries beside the current one, in UTC (ISO 8601). Null when only the current one does.
    /// </summary>
    [JsonPropertyName("previousSecretExpiresAt")]
    public DateTime? PreviousSecretExpiresAt { get; set; }

    /// <summary>
    /// What the endpoint hears.
    /// </summary>
    [JsonPropertyName("scope")]
    public required WebhookEndpointScope Scope { get; set; }

    /// <summary>
    /// When the endpoint was last changed, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("updatedAt")]
    public required DateTime UpdatedAt { get; set; }

    /// <summary>
    /// The HTTPS address Peal sends the events to.
    /// </summary>
    [JsonPropertyName("url")]
    public required string Url { get; set; }

    /// <summary>
    /// The ids of the workspaces a `partner` endpoint hears, as saved. Empty for every one it hears, and always empty on an endpoint of the `workspace` scope.
    /// </summary>
    [JsonPropertyName("workspaceIds")]
    public IEnumerable<string> WorkspaceIds { get; set; } = new List<string>();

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
