using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// One request that asked to change something in the workspace, as its activity log keeps it. Metadata only: never what the request or its answer carried.
/// </summary>
[Serializable]
public record ActivityEvent : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Who asked.
    /// </summary>
    [JsonPropertyName("actor")]
    public required ActivityActor Actor { get; set; }

    /// <summary>
    /// The key or the OAuth client the request came through. Null for a person in the web app, and on an event whose member closed their account since.
    /// </summary>
    [JsonPropertyName("application")]
    public ActivityApplication? Application { get; set; }

    /// <summary>
    /// The error's `code` when the request was refused or failed. Null when it succeeded.
    /// </summary>
    [JsonPropertyName("errorCode")]
    public string? ErrorCode { get; set; }

    /// <summary>
    /// The event's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// Whether staff acting as the member asked.
    /// </summary>
    [JsonPropertyName("impersonated")]
    public required bool Impersonated { get; set; }

    /// <summary>
    /// The ids the request's path named, by name (`postId`, `channelId`).
    /// </summary>
    [JsonPropertyName("objectIds")]
    public Dictionary<string, string> ObjectIds { get; set; } = new Dictionary<string, string>();

    /// <summary>
    /// When the request was made, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("occurredAt")]
    public required DateTime OccurredAt { get; set; }

    /// <summary>
    /// What was asked: the endpoint, as `group.endpoint` (`posts.schedule`), the MCP tool, as `mcp.&lt;tool&gt;` (`mcp.create_draft`), or the sign-in service's route, as `auth:&lt;path&gt;` (`auth:/organization/remove-member`).
    /// </summary>
    [JsonPropertyName("operation")]
    public required string Operation { get; set; }

    /// <summary>
    /// The request's id, as its `X-Request-Id` header gave it. Null when it had none.
    /// </summary>
    [JsonPropertyName("requestId")]
    public string? RequestId { get; set; }

    /// <summary>
    /// The HTTP status answered. Null when there is none, as for an MCP tool call.
    /// </summary>
    [JsonPropertyName("status")]
    public int? Status { get; set; }

    /// <summary>
    /// How the request authenticated.
    /// </summary>
    [JsonPropertyName("via")]
    public required ActivityVia Via { get; set; }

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
