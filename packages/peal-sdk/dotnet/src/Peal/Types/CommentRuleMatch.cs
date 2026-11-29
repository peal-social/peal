using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A comment a rule matched, and what came of it. For a rule with a private reply, a comment it `replied` to also has `privateReplyId`, the private reply made, or `privateCode`, why none was: `waiting` for the public reply to be out; `stopped` (the rule was stopped, paused or lost its private text first); `publicReplyFailed`, `publicReplyUnconfirmed` or `publicReplyWithdrawn` (no private reply follows a public one that is not out); the channel's private ability (`messagesOff`, `noApi`, `unsupported`, `reconnect`, `textTooLong`); or the inbox's refusal, by its name (`MissingPermission` when whoever started the rule may no longer send private replies, `PrivateReplyPending` when the comment has one already, `PrivateReplyNotPossible` past the 7 days, `AllowanceReached`, and others). `privateReplyId`, `privateCode` and `privateStatus` are null to a reader who may not read private replies (engagement:readMessages and, for an application, the owner's consent).
/// </summary>
[Serializable]
public record CommentRuleMatch : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The inbox's refusal, by its name, when `outcome` is `refused`. Null otherwise.
    /// </summary>
    [JsonPropertyName("code")]
    public string? Code { get; set; }

    /// <summary>
    /// The id of the comment the rule matched, as the inbox shows it.
    /// </summary>
    [JsonPropertyName("commentId")]
    public required string CommentId { get; set; }

    /// <summary>
    /// When the rule looked at the comment, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("lookedAt")]
    public required DateTime LookedAt { get; set; }

    /// <summary>
    /// What came of the comment.
    /// </summary>
    [JsonPropertyName("outcome")]
    public required CommentRuleOutcome Outcome { get; set; }

    /// <summary>
    /// Why the rule made no private reply to a comment it `replied` to. Null otherwise, for a rule without a private reply, and to a reader who may not read private replies.
    /// </summary>
    [JsonPropertyName("privateCode")]
    public string? PrivateCode { get; set; }

    /// <summary>
    /// The id of the private reply the rule made to a comment it `replied` to. Null otherwise, for a rule without a private reply, and to a reader who may not read private replies.
    /// </summary>
    [JsonPropertyName("privateReplyId")]
    public string? PrivateReplyId { get; set; }

    /// <summary>
    /// Where the private reply stands. Null when none was made, once it is purged, and to a reader who may not read private replies.
    /// </summary>
    [JsonPropertyName("privateStatus")]
    public CommentRulePrivateStatus? PrivateStatus { get; set; }

    /// <summary>
    /// The id of the public reply, as the inbox shows it, when `outcome` is `replied`. Null otherwise.
    /// </summary>
    [JsonPropertyName("replyId")]
    public string? ReplyId { get; set; }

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
