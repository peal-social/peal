using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The one private message the channel's account sent the author of a comment, on Instagram or a Facebook Page, in answer to that comment. Private correspondence: shown only to whoever may read the workspace's direct messages.
/// </summary>
[Serializable]
public record InboxPrivateReply : IJsonOnDeserialized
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
    /// The id of the comment whose author it went to.
    /// </summary>
    [JsonPropertyName("commentId")]
    public required string CommentId { get; set; }

    /// <summary>
    /// When the private reply was written, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// The private reply's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// Why it failed or is unconfirmed. Null otherwise.
    /// </summary>
    [JsonPropertyName("reason")]
    public InboxPrivateReplyReason? Reason { get; set; }

    /// <summary>
    /// The id of the comment rule that sent it. Null for a member's own.
    /// </summary>
    [JsonPropertyName("ruleId")]
    public string? RuleId { get; set; }

    /// <summary>
    /// When it was sent, failed or left unconfirmed, in UTC (ISO 8601). Null while it is on its way.
    /// </summary>
    [JsonPropertyName("settledAt")]
    public DateTime? SettledAt { get; set; }

    /// <summary>
    /// Where the private reply stands.
    /// </summary>
    [JsonPropertyName("status")]
    public required InboxPrivateReplyStatus Status { get; set; }

    /// <summary>
    /// The message, in plain text.
    /// </summary>
    [JsonPropertyName("text")]
    public required string Text { get; set; }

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
