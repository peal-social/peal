using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// One event on its way to an endpoint, as the endpoint's log keeps it.
/// </summary>
[Serializable]
public record WebhookDelivery : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many attempts were made so far, out of 8.
    /// </summary>
    [JsonPropertyName("attempts")]
    public required int Attempts { get; set; }

    /// <summary>
    /// When the delivery succeeded or failed for good, in UTC (ISO 8601). Null while it is pending.
    /// </summary>
    [JsonPropertyName("completedAt")]
    public DateTime? CompletedAt { get; set; }

    /// <summary>
    /// When the delivery was created, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// How long the last attempt took, in milliseconds. Null before the first attempt.
    /// </summary>
    [JsonPropertyName("durationMs")]
    public int? DurationMs { get; set; }

    /// <summary>
    /// The id of the endpoint the delivery goes to.
    /// </summary>
    [JsonPropertyName("endpointId")]
    public required string EndpointId { get; set; }

    /// <summary>
    /// Why the last attempt got no answer, when it got none. Null otherwise.
    /// </summary>
    [JsonPropertyName("error")]
    public WebhookAttemptError? Error { get; set; }

    /// <summary>
    /// The event's id, which the receiver gets as `webhook-id`.
    /// </summary>
    [JsonPropertyName("eventId")]
    public required string EventId { get; set; }

    /// <summary>
    /// The event's type.
    /// </summary>
    [JsonPropertyName("eventType")]
    public required WebhookEventType EventType { get; set; }

    /// <summary>
    /// Why the delivery failed for good, once it has. Null otherwise.
    /// </summary>
    [JsonPropertyName("failureReason")]
    public WebhookDeliveryFailure? FailureReason { get; set; }

    /// <summary>
    /// The delivery's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// When the last attempt was made, in UTC (ISO 8601). Null before the first.
    /// </summary>
    [JsonPropertyName("lastAttemptAt")]
    public DateTime? LastAttemptAt { get; set; }

    /// <summary>
    /// When the next attempt is made, in UTC (ISO 8601), while one is left. Null otherwise.
    /// </summary>
    [JsonPropertyName("nextAttemptAt")]
    public DateTime? NextAttemptAt { get; set; }

    /// <summary>
    /// The id of the delivery this one sends again. Null for an event's first delivery.
    /// </summary>
    [JsonPropertyName("redeliveryOf")]
    public string? RedeliveryOf { get; set; }

    /// <summary>
    /// The start of what the receiver answered the last attempt with, when that was not a success: one line, 256 characters at most. Null otherwise.
    /// </summary>
    [JsonPropertyName("responseExcerpt")]
    public string? ResponseExcerpt { get; set; }

    /// <summary>
    /// The HTTP status the receiver answered the last attempt with. Null before the first attempt, and when the last one got no answer.
    /// </summary>
    [JsonPropertyName("responseStatus")]
    public int? ResponseStatus { get; set; }

    /// <summary>
    /// Where the delivery is.
    /// </summary>
    [JsonPropertyName("status")]
    public required WebhookDeliveryStatus Status { get; set; }

    /// <summary>
    /// For a partner endpoint, the partner's own id for the workspace the event happened in. Null when the partner gave none, and for any other workspace.
    /// </summary>
    [JsonPropertyName("workspaceExternalId")]
    public string? WorkspaceExternalId { get; set; }

    /// <summary>
    /// The id of the workspace the event happened in: for a partner endpoint, one of the partner's workspaces.
    /// </summary>
    [JsonPropertyName("workspaceId")]
    public required string WorkspaceId { get; set; }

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
