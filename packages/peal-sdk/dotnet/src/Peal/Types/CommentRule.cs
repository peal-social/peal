using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A rule that answers comments holding a keyword, by itself.
/// </summary>
[Serializable]
public record CommentRule : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The id of the channel whose posts' comments the rule answers. Null for a post's rule.
    /// </summary>
    [JsonPropertyName("channelId")]
    public string? ChannelId { get; set; }

    /// <summary>
    /// What each channel the rule answers on can carry.
    /// </summary>
    [JsonPropertyName("channels")]
    public IEnumerable<ChannelCommentRule> Channels { get; set; } = new List<ChannelCommentRule>();

    /// <summary>
    /// When the rule was started, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// Why the rule ended. Null while it is active or paused.
    /// </summary>
    [JsonPropertyName("endedReason")]
    public CommentRuleEndReason? EndedReason { get; set; }

    /// <summary>
    /// Whether the rule holds a private reply, whoever reads it. Changing its keywords or reply, or setting it going again, then needs engagement:message.
    /// </summary>
    [JsonPropertyName("holdsPrivateReply")]
    public required bool HoldsPrivateReply { get; set; }

    /// <summary>
    /// The comment rule's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// The words the rule listens for, as it matches them: lower case, without accents.
    /// </summary>
    [JsonPropertyName("keywords")]
    public IEnumerable<string> Keywords { get; set; } = new List<string>();

    /// <summary>
    /// The latest comments the rule matched, newest first, 20 at most, with what came of each.
    /// </summary>
    [JsonPropertyName("matches")]
    public IEnumerable<CommentRuleMatch> Matches { get; set; } = new List<CommentRuleMatch>();

    /// <summary>
    /// The id of the post whose comments the rule answers. Null for a channel's rule.
    /// </summary>
    [JsonPropertyName("postId")]
    public string? PostId { get; set; }

    /// <summary>
    /// The private message sent to the author of each comment the rule answered in public, once that reply is out, where a channel can carry it. Null when the rule has none, and to a reader who may not read private replies.
    /// </summary>
    [JsonPropertyName("privateReply")]
    public string? PrivateReply { get; set; }

    /// <summary>
    /// The public reply the rule sends.
    /// </summary>
    [JsonPropertyName("reply")]
    public required string Reply { get; set; }

    /// <summary>
    /// The user id of the member who started the rule. Null for an API key, and once they left Peal.
    /// </summary>
    [JsonPropertyName("startedBy")]
    public string? StartedBy { get; set; }

    /// <summary>
    /// Where the rule stands.
    /// </summary>
    [JsonPropertyName("status")]
    public required CommentRuleStatus Status { get; set; }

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
