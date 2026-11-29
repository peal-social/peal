using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A request for a post to go out at a time, in a workspace where it needs an approval first, and what was decided: the record of who approved what, and when.
/// </summary>
[Serializable]
public record ApprovalRequest : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Who decided, and when. Null until someone approves the post or asks for changes.
    /// </summary>
    [JsonPropertyName("decision")]
    public ApprovalRequestDecision? Decision { get; set; }

    /// <summary>
    /// The approval request's id. Send it back as `approvalId` to decide.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// The id of the post the approval is for.
    /// </summary>
    [JsonPropertyName("postId")]
    public required string PostId { get; set; }

    /// <summary>
    /// When the approval was asked for, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("requestedAt")]
    public required DateTime RequestedAt { get; set; }

    /// <summary>
    /// The user id of the member who asked. Null when an API key did, and to whoever reads through a review link.
    /// </summary>
    [JsonPropertyName("requestedBy")]
    public string? RequestedBy { get; set; }

    /// <summary>
    /// The name of the member who asked. Null when an API key did, or when Peal no longer knows the member.
    /// </summary>
    [JsonPropertyName("requestedByName")]
    public string? RequestedByName { get; set; }

    /// <summary>
    /// How whoever asked reached Peal.
    /// </summary>
    [JsonPropertyName("requestedVia")]
    public required ApprovalOrigin RequestedVia { get; set; }

    /// <summary>
    /// The time asked for, with the time zone it was chosen in.
    /// </summary>
    [JsonPropertyName("schedule")]
    public required PostSchedule Schedule { get; set; }

    /// <summary>
    /// Where the request stands.
    /// </summary>
    [JsonPropertyName("status")]
    public required ApprovalStatus Status { get; set; }

    /// <summary>
    /// A fingerprint (SHA-256, in hex) of what the post said when the approval was asked for: its text, its media and their alt text, its channels and its options on each. Send it back with `id` to decide.
    /// </summary>
    [JsonPropertyName("subjectHash")]
    public required string SubjectHash { get; set; }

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
