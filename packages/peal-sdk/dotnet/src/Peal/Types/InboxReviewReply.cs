using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A public answer to a review, sent from Peal as the location. A review holds one reply on the platform: a new one replaces it.
/// </summary>
[Serializable]
public record InboxReviewReply : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The user id of the member who wrote it. Null for an API key, and once their account is closed.
    /// </summary>
    [JsonPropertyName("authorId")]
    public string? AuthorId { get; set; }

    /// <summary>
    /// When the reply was written, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// The reply's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// Why it failed or is unconfirmed. Null otherwise.
    /// </summary>
    [JsonPropertyName("reason")]
    public InboxReviewReplyReason? Reason { get; set; }

    /// <summary>
    /// The id of the review it answers.
    /// </summary>
    [JsonPropertyName("reviewId")]
    public required string ReviewId { get; set; }

    /// <summary>
    /// When it was sent, failed, left unconfirmed or withdrawn, in UTC (ISO 8601). Null while it is on its way.
    /// </summary>
    [JsonPropertyName("settledAt")]
    public DateTime? SettledAt { get; set; }

    /// <summary>
    /// Where the reply stands.
    /// </summary>
    [JsonPropertyName("status")]
    public required InboxReplyStatus Status { get; set; }

    /// <summary>
    /// The reply, in plain text.
    /// </summary>
    [JsonPropertyName("text")]
    public required string Text { get; set; }

    /// <summary>
    /// The id of the location's thread.
    /// </summary>
    [JsonPropertyName("threadId")]
    public required string ThreadId { get; set; }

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
